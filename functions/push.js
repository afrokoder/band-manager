function pushMessage(token, title, body, data = {}) {
  return {
    token,
    data: Object.fromEntries(Object.entries({ ...data, title, body }).map(([key, value]) => [key, String(value)])),
    webpush: { headers: { Urgency: 'high', TTL: '86400' } },
  }
}

function staleToken(error) {
  return ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'].includes(error?.code)
}

module.exports = { pushMessage, staleToken }
