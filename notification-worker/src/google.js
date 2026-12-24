// REST client for Workers. No Admin SDK or service-account credentials in Vite.
const encoder = new TextEncoder()
function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}
const encoded = value => base64url(encoder.encode(JSON.stringify(value)))
let cachedToken
let cachedIdentity
let expiresAt = 0
export async function googleAccess(env, fetcher = fetch) {
  const account = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT || '{}')
  if (account.project_id !== env.FIREBASE_PROJECT_ID || !account.client_email || !account.private_key) throw new Error('Invalid Firebase service account configuration')
  if (cachedIdentity === account.client_email && cachedToken && Date.now() < expiresAt - 60000) return cachedToken
  const pem = account.private_key.replace(/-----[^-]+-----/g, '').replace(/\s/g, '')
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), c => c.charCodeAt(0)),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const now = Math.floor(Date.now()/1000)
  const unsigned = encoded({alg:'RS256',typ:'JWT'}) + '.' + encoded({
    iss: account.client_email, scope:'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging',
    aud:'https://oauth2.googleapis.com/token', iat:now, exp:now+3600
  })
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(unsigned))
  const response = await fetcher('https://oauth2.googleapis.com/token', {
    method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:unsigned+'.'+base64url(sig)})
  })
  const data = await response.json()
  if (!response.ok || !data.access_token) throw new Error('Google OAuth exchange failed ('+response.status+')')
  cachedToken = data.access_token; cachedIdentity = account.client_email; expiresAt = Date.now() + Number(data.expires_in || 3600)*1000
  return cachedToken
}
export function decodeValue(value) {
  if (!value) return null
  if ('mapValue' in value) return decodeFields(value.mapValue.fields)
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(decodeValue)
  if ('integerValue' in value) return Number(value.integerValue)
  if ('doubleValue' in value) return Number(value.doubleValue)
  if ('booleanValue' in value) return value.booleanValue
  if ('stringValue' in value) return value.stringValue
  if ('timestampValue' in value) return value.timestampValue
  return null
}
export const decodeFields = fields => Object.fromEntries(Object.entries(fields || {}).map(([key,value])=>[key,decodeValue(value)]))
export const relativePath = name => String(name || '').split('/documents/')[1] || ''
const toRow = doc => ({name: doc.name, path:relativePath(doc.name), id:doc.name.split('/').pop(), data:decodeFields(doc.fields)})
const field = fieldPath => ({fieldPath})
export const filter = (name, op, value) => ({fieldFilter:{field:field(name),op,value}})
export const timestamp = value => ({timestampValue:value})
export const string = value => ({stringValue:value})
export const integer = value => ({integerValue:String(value)})
export function makeQuery(collection, {allDescendants=false, filters=[], order=[], cursor, limit=100}={}) {
  const query={from:[{collectionId:collection,allDescendants}],limit}
  if(filters.length) query.where=filters.length===1?filters[0]:{compositeFilter:{op:'AND',filters}}
  if(order.length) query.orderBy=order.map(name=>({field:field(name),direction:'ASCENDING'}))
  if(cursor?.doc) query.startAt={values:[timestamp(cursor.stamp),{referenceValue:cursor.doc}],before:false}
  return query
}
export function googleClient(env, accessToken, fetcher=fetch) {
  const root='https://firestore.googleapis.com/v1/projects/'+encodeURIComponent(env.FIREBASE_PROJECT_ID)+'/databases/(default)/documents'
  const headers={Authorization:'Bearer '+accessToken,'Content-Type':'application/json'}
  async function request(url,options={}) {
    const response=await fetcher(url,{...options,headers})
    if(response.status===404 && !options.method) return null
    if(!response.ok) throw new Error('Google API request failed ('+response.status+')')
    return response.json()
  }
  return {
    async query(collection,opts) {
      const rows=await request(root+':runQuery',{method:'POST',body:JSON.stringify({structuredQuery:makeQuery(collection,opts)})})
      return {rows:rows.filter(e=>e.document).map(e=>toRow(e.document)),readTime:rows.at(-1)?.readTime}
    },
    async get(path) {
      const doc=await request(root+'/'+path.split('/').map(encodeURIComponent).join('/'))
      return doc?toRow(doc):null
    },
    async send(token,payload) {
      const response=await fetcher('https://fcm.googleapis.com/v1/projects/'+encodeURIComponent(env.FIREBASE_PROJECT_ID)+'/messages:send',{
        method:'POST',headers,body:JSON.stringify({message:{
          token,data:Object.fromEntries(Object.entries(payload).map(([k,v])=>[k,String(v)])),
          webpush:{headers:{Urgency:'high',TTL:'86400'}}
        }})
      })
      const data=await response.json().catch(()=>({}))
      if(response.ok) return {ok:true}
      const code=data.error?.details?.find(d=>d.errorCode)?.errorCode || data.error?.status || 'UNKNOWN'
      return {ok:false,code,permanent:code==='UNREGISTERED'||code==='SENDER_ID_MISMATCH'}
    }
  }
}
export async function tokenHash(token) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(token))),b=>b.toString(16).padStart(2,'0')).join('').slice(0,40)
}
