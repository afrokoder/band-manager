import { useEffect, useMemo, useRef, useState } from 'react'
import { DndContext, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core'
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useAuth } from '../../contexts/AuthContext'
import { useSetlists, useSetlistViews } from '../../hooks/useSetlists'
import { useServices } from '../../hooks/useServices'
import { useSongs } from '../../hooks/useSongs'
import { useLoops } from '../../hooks/useLoops'
import { extractYouTubeId, youtubeThumbnail } from '../../utils/youtube'
import { uploadMediaFile } from '../../utils/mediaUpload'
import BottomSheet from '../ui/BottomSheet'
import { useAppDialog } from '../ui/AppDialog'
import SongMediaFields from '../Songs/SongMediaFields'
import { createSetlistPdfFile, downloadPdfFile } from '../../utils/pdfExport'
import { createSetlistSong, isSetlistOnlySong, prepareSetlistSong, songSourceLabel } from '../../utils/setlistSongs'

const ELIGIBLE_SECTIONS = ['Morning Worship', 'Praise', 'Worship', 'Offering']
const KEYS = ['A', 'Bb', 'B', 'C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab']
const TAGS = ['worship', 'praise', 'afrobeats', 'reggae', 'praise break', 'rock & roll', 'highlife', 'aria aria (woro)']
const STEPS = ['Details', 'Songs', 'Set Settings', 'Review']
const emptySongSection = () => ({ label: 'Verse 1', chords: '', lyrics: '' })
const isPublished = status => status === 'submitted' || status === 'published'

const formatUpdated = (value) => {
  if (!value?.toDate) return 'Saved recently'
  const date = value.toDate()
  const diff = Date.now() - date.getTime()
  if (diff < 60 * 60 * 1000) return 'Updated recently'
  if (diff < 24 * 60 * 60 * 1000) return `Updated ${Math.max(1, Math.round(diff / 3600000))}h ago`
  return `Updated ${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
}

function Stepper({ step }) {
  return (
    <div className="setlist-stepper">
      {STEPS.map((label, index) => (
        <div key={label} className={`setlist-step ${index + 1 <= step ? 'active' : ''}`}>
          <span>{index + 1}</span>
          <small>{label}</small>
        </div>
      ))}
    </div>
  )
}

function SortableSong({ item, index, onRemove, onEdit }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.uid })
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.45 : 1 }
  return (
    <div ref={setNodeRef} style={style} className="setlist-song-item">
      <button className="setlist-grab" type="button" {...attributes} {...listeners} aria-label={`Reorder ${item.title}`}>⋮⋮</button>
      <span className="setlist-song-number">{index + 1}</span>
      <div className="setlist-song-copy">
        <div className="setlist-song-title">{item.title}</div>
        <div className="setlist-song-source">{songSourceLabel(item)}{item.link ? ' · Link attached' : ''}</div>
      </div>
      {isSetlistOnlySong(item) && <button className="setlist-text-btn" type="button" onClick={() => onEdit(item)}>Edit</button>}
      <button className="setlist-remove" type="button" onClick={() => onRemove(item.uid)} aria-label={`Remove ${item.title}`}>✕</button>
    </div>
  )
}

function SetlistOnlySongForm({ onAdd, song, onCancel }) {
  const [title, setTitle] = useState(song?.title || '')
  const [author, setAuthor] = useState(song?.author || '')
  const [tag, setTag] = useState(song?.tags?.[0] || '')
  const [notes, setNotes] = useState(song?.notes || '')
  const [sections, setSections] = useState(song?.sections?.length ? song.sections : [emptySongSection()])
  const [ytUrl, setYtUrl] = useState(song?.link || '')
  const [attachment, setAttachment] = useState(song?.attachment || null)
  const [voiceMemo, setVoiceMemo] = useState(song?.voiceMemo || null)
  const videoId = useMemo(() => {
    try {
      const url = new URL(ytUrl.trim())
      if (!['https:', 'http:'].includes(url.protocol)) return null
      if (url.hostname !== 'youtu.be' && url.hostname !== 'youtube.com' && !url.hostname.endsWith('.youtube.com')) return null
      return extractYouTubeId(ytUrl)
    } catch { return null }
  }, [ytUrl])
  const canAdd = !!title.trim() && (!ytUrl.trim() || !!videoId)

  const submit = () => {
    if (!canAdd) return
    onAdd(createSetlistSong({ title, author, tag, notes, sections, youtubeUrl: ytUrl, videoId, attachment, voiceMemo }, song?.uid))
    setTitle(''); setAuthor(''); setTag(''); setNotes('')
    setSections([emptySongSection()]); setYtUrl(''); setAttachment(null); setVoiceMemo(null)
  }

  const updSection = (i, field, val) => setSections(items => items.map((item, index) => index === i ? { ...item, [field]: val } : item))

  return (
    <div className="setlist-manual-card">
      <div className="setlist-info-card">{song ? 'Edit this set list song.' : 'This song will be saved in this set list only, not in the Song Library.'}</div>
      <div className="form-row"><label className="form-label">Title <span style={{ color: 'var(--danger)' }}>*</span></label><input className="form-input" value={title} onChange={e => setTitle(e.target.value)} placeholder="Song title" /></div>
      <div className="form-row"><label className="form-label">Author <span className="optional">(optional)</span></label><input className="form-input" value={author} onChange={e => setAuthor(e.target.value)} placeholder="Songwriter / artist" /></div>
      <div className="form-row"><label className="form-label">Mood <span className="optional">(optional)</span></label><div className="chips">{TAGS.map(item => <button type="button" key={item} className={`chip ${tag === item ? 'active' : ''}`} onClick={() => setTag(tag === item ? '' : item)}>{item}</button>)}</div></div>
      <div className="form-row">
        <label className="form-label">YouTube Link <span className="optional">(optional)</span></label>
        <input className="form-input" value={ytUrl} onChange={e => setYtUrl(e.target.value)} placeholder="https://youtu.be/..." />
        {ytUrl && !videoId && <div className="setlist-link-help error">That does not look like a YouTube link yet.</div>}
        {videoId && <div className="setlist-manual-preview"><img src={youtubeThumbnail(videoId)} alt="YouTube preview" /><span>Link ready</span></div>}
      </div>
      <SongMediaFields attachment={attachment} voiceMemo={voiceMemo} onAttachmentChange={setAttachment} onVoiceMemoChange={setVoiceMemo} />
      <div className="setlist-manual-sections">
        <div className="between"><span className="form-label">Sections / Lyrics <span className="optional">(optional)</span></span><button className="setlist-text-btn" type="button" onClick={() => setSections(items => [...items, emptySongSection()])}>+ Add</button></div>
        {sections.map((sec, i) => (
          <div className="setlist-manual-section" key={i}>
            {sections.length > 1 && <button className="setlist-section-x" type="button" onClick={() => setSections(items => items.filter((_, index) => index !== i))}>✕</button>}
            <input className="form-input" value={sec.label} onChange={e => updSection(i, 'label', e.target.value)} placeholder="Section name" />
            <input className="form-input" value={sec.chords} onChange={e => updSection(i, 'chords', e.target.value)} placeholder="Chords (e.g. D A Bm G)" />
            <textarea className="form-textarea" rows={3} value={sec.lyrics} onChange={e => updSection(i, 'lyrics', e.target.value)} placeholder="Lyrics…" />
          </div>
        ))}
      </div>
      <div className="form-row"><label className="form-label">Notes <span className="optional">(optional)</span></label><textarea className="form-textarea" rows={2} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Capo, arrangement, vocal notes…" /></div>
      <button className="btn-primary" type="button" disabled={!canAdd} onClick={submit}>{song ? 'Save Song Changes' : 'Add to This Set List'}</button>
      {song && <button className="btn-secondary" type="button" onClick={onCancel} style={{ marginTop: 8 }}>Cancel Edit</button>}
    </div>
  )
}

function MediaLink({ media, voice = false }) {
  if (!media?.url) return null
  return voice ? (
    <div className="setlist-media-item"><strong>Voice memo</strong><audio controls preload="metadata" src={media.url} /></div>
  ) : (
    <a className="setlist-media-download" href={media.url} target="_blank" rel="noreferrer">⌁ {media.name || 'Download attachment'}</a>
  )
}

function SetlistSongDetails({ song }) {
  const sections = song.sections || []
  if (!sections.length && !song.notes && !song.attachment?.url && !song.voiceMemo?.url) return null
  return (
    <details className="setlist-song-details">
      <summary>Song details</summary>
      {sections.map((section, index) => (
        <div className="setlist-song-detail-section" key={index}>
          <strong>{section.label}</strong>
          {section.chords && <div className="setlist-song-chords">{section.chords}</div>}
          {section.lyrics && <p>{section.lyrics}</p>}
        </div>
      ))}
      {song.notes && <div className="setlist-song-detail-section"><strong>Notes</strong><p>{song.notes}</p></div>}
      <MediaLink media={song.attachment} />
      <MediaLink media={song.voiceMemo} voice />
    </details>
  )
}

function formatAuditTime(value) {
  const date = value?.toDate?.() || (value instanceof Date ? value : null)
  if (!date) return ''
  return date.toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit',
  })
}

function SongAction({ song }) {
  const audioRef = useRef(null)
  const [playing, setPlaying] = useState(false)

  if (song.link) {
    return <a href={song.link} target="_blank" rel="noreferrer" aria-label={`Open link for ${song.title}`}>↗</a>
  }
  if (!song.voiceMemo?.url) return null

  const toggle = async () => {
    const audio = audioRef.current
    if (!audio) return
    if (audio.paused) {
      try { await audio.play(); setPlaying(true) } catch (e) { console.error(e) }
    } else {
      audio.pause(); setPlaying(false)
    }
  }

  return (
    <div className="setlist-song-audio-action">
      <button type="button" className="setlist-song-play" onClick={toggle} aria-label={`${playing ? 'Pause' : 'Play'} voice memo for ${song.title}`}>
        {playing ? '❚❚' : '▶'}
      </button>
      <audio ref={audioRef} src={song.voiceMemo.url} preload="metadata" onEnded={() => setPlaying(false)} />
    </div>
  )
}

function SetlistViewer({ setlist, onClose, canEdit = false, canDelete = canEdit, onEdit, onDelete }) {
  const dialog = useAppDialog()
  const { user, isAdmin } = useAuth()
  const { songs: librarySongs } = useSongs()
  const canSeeViews = !!setlist && (isAdmin || setlist.createdBy === user?.uid)
  const { views, loading: viewsLoading, recordView } = useSetlistViews(setlist?.id, canSeeViews)
  const [showViews, setShowViews] = useState(false)
  const [sharingPdf, setSharingPdf] = useState(false)
  const recordedRef = useRef(new Set())

  useEffect(() => {
    if (!setlist?.id || recordedRef.current.has(setlist.id)) return
    recordedRef.current.add(setlist.id)
    recordView(setlist).catch(err => console.error('Could not record set list view:', err))
  }, [setlist?.id])

  if (!setlist) return null
  const submittedTime = formatAuditTime(setlist.submittedAt || setlist.createdAt)
  const editedTime = formatAuditTime(setlist.lastEditedAt || setlist.updatedAt)

  const shareSetlist = async () => {
    setSharingPdf(true)
    try {
      const pdfFile = await createSetlistPdfFile(setlist, librarySongs)
      const fileShare = { files: [pdfFile] }
      if (navigator.share && (!navigator.canShare || navigator.canShare(fileShare))) {
        await navigator.share({
          title: setlist.title || `${setlist.section} Set List`,
          text: `${setlist.serviceDateStr || 'Service'} - ${setlist.section || 'Set List'}`,
          files: [pdfFile],
        })
      } else {
        downloadPdfFile(pdfFile)
        dialog.alert('This device does not support sharing PDF files directly, so the set list PDF was downloaded instead.', { title:'PDF downloaded' })
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        console.error('Could not create/share set list PDF:', err)
        dialog.alert('Could not create the set list PDF. Please try again.', { title:'PDF error', tone:'danger' })
      }
    } finally {
      setSharingPdf(false)
    }
  }

  return (
    <BottomSheet
      open
      onClose={onClose}
      title="Set List"
      subtitle={`${setlist.serviceDateStr || 'Service'} · ${setlist.section}`}
      action={canEdit && onEdit ? { label: 'Edit', onPress: onEdit } : null}
    >
      <div className="setlist-view-hero">
        <div><div className="label-caps">{setlist.section}</div><div className="setlist-view-title">{setlist.title || `${setlist.section} Set List`}</div></div>
        <div className="setlist-view-hero-actions"><button type="button" className="setlist-share-btn" onClick={shareSetlist} disabled={sharingPdf} aria-label="Share set list"><svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 10.7l6.8-4.2M8.6 13.3l6.8 4.2"/></svg><span>{sharingPdf ? 'Preparing PDF…' : 'Share PDF'}</span></button><div className="setlist-status published">Published</div></div>
      </div>
      <div className="setlist-meta-row">
        <span>Key <strong>{setlist.setKey || '—'}</strong></span>
        <span>Tempo <strong>{setlist.tempo ? `${setlist.tempo} BPM` : '—'}</strong></span>
        <span>Loop {setlist.loopSrc ? <button type="button" className="setlist-loop-link" onClick={()=>{window.dispatchEvent(new CustomEvent('agm-open-loop',{detail:{src:setlist.loopSrc}}));onClose()}}><strong>{setlist.loopName || 'Open loop'}</strong> ›</button> : <strong>None</strong>}</span>
      </div>
      <div className="setlist-view-list">
        {(setlist.songs || []).map((song, index) => (
          <div className="setlist-view-song-group" key={song.uid || `${song.title}-${index}`}>
            <div className="setlist-view-song">
              <span>{index + 1}</span><div><strong>{song.title}</strong><small>{[song.author, songSourceLabel(song)].filter(Boolean).join(' · ')}</small></div>
              <SongAction song={song} />
            </div>
            {isSetlistOnlySong(song) && <SetlistSongDetails song={song} />}
          </div>
        ))}
      </div>
      {setlist.notes && <div className="setlist-team-notes"><span className="form-label">Team notes</span><p>{setlist.notes}</p></div>}
      {(setlist.attachment?.url || setlist.voiceMemo?.url) && (
        <div className="setlist-submission-media"><span className="form-label">Set list media</span><MediaLink media={setlist.voiceMemo} voice /><MediaLink media={setlist.attachment} /></div>
      )}

      <div className="setlist-audit-card">
        <div><span>Submitted by</span><strong>{setlist.createdByName || 'Team member'}</strong>{submittedTime && <small>{submittedTime}</small>}</div>
        {setlist.lastEditedByName && (
          <div><span>Last edited by</span><strong>{setlist.lastEditedByName}</strong>{editedTime && <small>{editedTime}</small>}</div>
        )}
      </div>

      {canSeeViews && (
        <div className="setlist-views-card">
          <button type="button" className="setlist-views-toggle" onClick={() => setShowViews(value => !value)}>
            <span><strong>View activity</strong><small>{views.length} recorded view{views.length === 1 ? '' : 's'}</small></span>
            <span>{showViews ? '⌃' : '⌄'}</span>
          </button>
          {showViews && (
            <div className="setlist-view-activity-list">
              {viewsLoading ? <div className="setlist-view-activity-empty">Loading…</div> : views.length === 0 ? <div className="setlist-view-activity-empty">No team members have opened this set list yet.</div> : views.map(view => (
                <div className="setlist-view-activity-row" key={view.id}>
                  <div><strong>{view.viewerName || 'Team member'}</strong><small>{formatAuditTime(view.viewedAt) || 'Just now'}</small></div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {canDelete && onDelete && <button type="button" className="btn-danger" style={{ marginTop: 18 }} onClick={onDelete}>Delete Set List</button>}
    </BottomSheet>
  )
}

export { SetlistViewer }

export default function SetlistBuilder({ showAdd, onAddClose }) {
  const dialog = useAppDialog()
  const { user, profile, isAdmin } = useAuth()
  const { songs: librarySongs } = useSongs()
  const { services } = useServices()
  const { setlists, loading, createSetlist, updateSetlist, deleteSetlist } = useSetlists()
  const { loops } = useLoops()

  const [tab, setTab] = useState('upcoming')
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState(null)
  const [viewing, setViewing] = useState(null)
  const [step, setStep] = useState(1)
  const [serviceId, setServiceId] = useState('')
  const [section, setSection] = useState('')
  const [title, setTitle] = useState('')
  const [selectedSongs, setSelectedSongs] = useState([])
  const [songMode, setSongMode] = useState('library')
  const [editingSong, setEditingSong] = useState(null)
  const [songQuery, setSongQuery] = useState('')
  const [setKey, setSetKey] = useState('')
  const [tempo, setTempo] = useState('')
  const [loopName, setLoopName] = useState('')
  const [loopSrc, setLoopSrc] = useState('')
  const [notes, setNotes] = useState('')
  const [attachment, setAttachment] = useState(null)
  const [voiceMemo, setVoiceMemo] = useState(null)
  const [busy, setBusy] = useState(false)
  const [uploadPct, setUploadPct] = useState(null)
  const [saveError, setSaveError] = useState('')

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 5 } }))
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const myId = user?.uid
  const byServiceDate = (a, b) => (a.serviceDateTs || Number.MAX_SAFE_INTEGER) - (b.serviceDateTs || Number.MAX_SAFE_INTEGER)
  const futurePublished = setlists.filter(s => isPublished(s.status) && (s.serviceDateTs || 0) >= today.getTime()).sort(byServiceDate)
  const drafts = setlists.filter(s => s.status === 'draft' && s.createdBy === myId).sort(byServiceDate)
  const past = setlists.filter(s => isPublished(s.status) && (s.serviceDateTs || 0) < today.getTime()).sort(byServiceDate)
  const visibleRows = tab === 'drafts' ? drafts : futurePublished
  const selectedService = services.find(s => s.id === serviceId)
  const assignedSectionsForUser = service => {
    if (!service || !myId) return []
    const sections = []
    ELIGIBLE_SECTIONS.forEach(name => {
      if ((service.sections?.[name] || []).includes(myId)) sections.push(name)
    })
    if ((service.sections?.['Praise & Worship'] || []).includes(myId)) {
      if (!sections.includes('Praise')) sections.push('Praise')
      if (!sections.includes('Worship')) sections.push('Worship')
    }
    return sections
  }
  const futureServices = useMemo(() => services.filter(service =>
    (service.dateTs || 0) >= today.getTime() && assignedSectionsForUser(service).length > 0
  ), [services, myId])
  const availableSections = useMemo(() => assignedSectionsForUser(selectedService), [selectedService, myId])
  const publishedForSection = (name) => setlists.find(item =>
    isPublished(item.status) && item.serviceId === serviceId && item.section === name && item.id !== editing?.id
  )
  const filteredLibrary = librarySongs.filter(song => !songQuery.trim() || song.title?.toLowerCase().includes(songQuery.toLowerCase()) || song.author?.toLowerCase().includes(songQuery.toLowerCase()))

  const resetBuilder = () => {
    setEditing(null); setStep(1); setServiceId(''); setSection(''); setTitle(''); setSelectedSongs([])
    setSongMode('library'); setEditingSong(null); setSongQuery(''); setSetKey(''); setTempo(''); setLoopName(''); setLoopSrc(''); setNotes('')
    setAttachment(null); setVoiceMemo(null); setSaveError('')
  }
  const openCreate = () => { resetBuilder(); setCreating(true); onAddClose?.() }
  const openEdit = (item) => {
    setEditing(item); setServiceId(item.serviceId || ''); setSection(item.section || ''); setTitle(item.title || '')
    setSelectedSongs(item.songs || []); setSongMode('library'); setEditingSong(null); setSongQuery(''); setSetKey(item.setKey || ''); setTempo(item.tempo?.toString?.() || '')
    setLoopName(item.loopName || ''); setLoopSrc(item.loopSrc || ''); setNotes(item.notes || ''); setAttachment(null); setVoiceMemo(null); setSaveError(''); setStep(1); setCreating(true)
  }
  useEffect(() => { if (showAdd && !creating) openCreate() }, [showAdd])
  useEffect(() => {
    const openLinkedSet = () => {
      const id = new URL(window.location.href).searchParams.get('setlist')
      if (!id) return
      const item = setlists.find(row => row.id === id && isPublished(row.status))
      if (item) setViewing(item)
    }
    openLinkedSet()
    window.addEventListener('setlist-link-change', openLinkedSet)
    return () => window.removeEventListener('setlist-link-change', openLinkedSet)
  }, [setlists])
  useEffect(() => { if (section && !availableSections.includes(section)) setSection('') }, [serviceId, availableSections, section])
  const closeBuilder = () => { if (busy) return; setCreating(false); resetBuilder(); onAddClose?.() }

  const addLibrarySong = (song) => setSelectedSongs(current => current.some(item => item.songId === song.id) ? current : [...current, {
    uid: `library-${song.id}-${Date.now()}`, source: 'library', songId: song.id, title: song.title,
    link: song.youtubeUrl || null, attachment: song.attachment || null, voiceMemo: song.voiceMemo || null,
  }])
  const removeSong = uid => {
    setSelectedSongs(current => current.filter(item => item.uid !== uid))
    if (editingSong?.uid === uid) setEditingSong(null)
  }
  const editSetlistSong = song => {
    setEditingSong(song); setSongMode('setlist')
    requestAnimationFrame(() => document.querySelector('.setlist-manual-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }
  const saveSetlistSong = song => {
    setSelectedSongs(current => current.some(item => item.uid === song.uid)
      ? current.map(item => item.uid === song.uid ? song : item)
      : [...current, song])
    setEditingSong(null)
  }
  const handleDragEnd = ({ active, over }) => {
    if (!over || active.id === over.id) return
    setSelectedSongs(current => arrayMove(current, current.findIndex(item => item.uid === active.id), current.findIndex(item => item.uid === over.id)))
  }

  const buildPayload = async (status) => {
    const onUploadProgress = fraction => setUploadPct(Math.round(fraction * 100))
    const [uploadedAttachment, uploadedVoiceMemo] = await Promise.all([
      attachment ? uploadMediaFile(attachment, user?.uid, 'setlists', onUploadProgress) : Promise.resolve(null),
      voiceMemo ? uploadMediaFile(voiceMemo, user?.uid, 'setlists', onUploadProgress) : Promise.resolve(null),
    ])
    const songs = []
    for (const song of selectedSongs) {
      const prepared = await prepareSetlistSong(song, file => uploadMediaFile(file, user?.uid, 'setlists', onUploadProgress))
      songs.push(prepared)
      if (prepared !== song) setSelectedSongs(current => current.map(item => item.uid === prepared.uid ? prepared : item))
    }
    return {
      serviceId, serviceDateStr: selectedService?.dateStr || editing?.serviceDateStr || '', serviceDateTs: selectedService?.dateTs || editing?.serviceDateTs || 0,
      section, title: title.trim() || `${section} Set List`, songs, setKey: setKey || null,
      tempo: parseInt(tempo) || null, loopName: loopName || null, loopSrc: loopSrc || null,
      loopBpm: loops.find(loop => loop.src === loopSrc)?.bpm || null, loopKey: loops.find(loop => loop.src === loopSrc)?.key || null, notes: notes.trim() || null,
      attachment: uploadedAttachment || editing?.attachment || null, voiceMemo: uploadedVoiceMemo || editing?.voiceMemo || null,
      status, createdBy: editing?.createdBy || user?.uid, createdByName: editing?.createdByName || profile?.name || '',
      ...(status === 'published' && !isPublished(editing?.status) ? { submittedAt: new Date() } : {}),
      ...(editing && isPublished(editing.status) ? { lastEditedBy: user?.uid, lastEditedByName: profile?.name || '', lastEditedAt: new Date() } : {}),
    }
  }

  const save = async status => {
    if (!serviceId || !section || selectedSongs.length === 0) return
    setBusy(true); setUploadPct(null); setSaveError('')
    try {
      const data = await buildPayload(status)
      if (editing) await updateSetlist(editing.id, data, editing)
      else await createSetlist(data)
      setCreating(false); resetBuilder(); setTab(status === 'draft' ? 'drafts' : 'upcoming')
    } catch (e) {
      console.error(e); setSaveError(e?.message || 'Could not save this set list.')
    } finally { setBusy(false); setUploadPct(null) }
  }

  const canManageItem = item => (isAdmin || item.createdBy === myId) && (item.serviceDateTs || 0) >= today.getTime()
  const handleDelete = async item => {
    if (!canManageItem(item)) return
    if (!await dialog.confirm('This will remove it from the service.', { title:'Delete this set list?', confirmLabel:'Delete', tone:'danger' })) return
    await deleteSetlist(item)
    setViewing(null)
  }
  const canGoNext = step === 1 ? !!serviceId && !!section : step === 2 ? selectedSongs.length > 0 && !editingSong : true

  return (
    <>
      <div className="setlist-page-head">
        <div><span className="page-title">Set Lists</span><p>Create, continue, and review service set lists.</p></div>
      </div>
      <div className="setlist-overview-card">
        <div><span>Upcoming</span><strong>{futurePublished.length}</strong></div>
        <div><span>My Drafts</span><strong>{drafts.filter(item => item.createdBy === myId).length}</strong></div>
      </div>
      <div className="setlist-tabs">
        {[['upcoming', 'Upcoming'], ['drafts', 'Drafts']].map(([id, label]) => <button key={id} type="button" className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>{label}</button>)}
      </div>

      {loading ? <div className="setlist-loading"><div className="spinner" /></div> : visibleRows.length === 0 ? (
        <div className="setlist-empty-card"><div className="setlist-empty-icon">♫</div><strong>{tab === 'drafts' ? 'No saved drafts' : 'No upcoming set lists'}</strong><span>{tab === 'drafts' ? 'Only drafts you create are visible here.' : 'Use the + button beside your profile to create one.'}</span></div>
      ) : (
        <div className="setlist-home-list">{visibleRows.map((item, index) => {
          const featured = tab === 'upcoming' && index === 0
          return (
            <button key={item.id} className={`setlist-home-card ${featured ? 'featured' : ''}`} type="button" onClick={() => item.status === 'draft' ? openEdit(item) : setViewing(item)}>
              <div className="setlist-date-badge"><span>{item.serviceDateStr?.split(',')?.[0] || 'SET'}</span><strong>{item.serviceDateStr?.match(/\d+/)?.[0] || '•'}</strong></div>
              <div className="setlist-home-copy">{featured && <small className="setlist-next-label">Next service</small>}<strong>{item.title || `${item.section} Set List`}</strong><span>{item.serviceDateStr || 'Service'} · {item.section}</span><small>{item.songs?.length || 0} songs · {formatUpdated(item.updatedAt || item.createdAt)}</small></div>
              <span className={`setlist-status ${item.status === 'draft' ? 'draft' : 'published'}`}>{item.status === 'draft' ? 'Draft' : 'Published'}</span>
            </button>
          )
        })}</div>
      )}

      <BottomSheet open={creating} onClose={closeBuilder} title={editing ? 'Edit Set List' : 'Create Set List'} subtitle={`Step ${step} of 4 · ${STEPS[step - 1]}`}>
        <Stepper step={step} />
        {step === 1 && <>
          <div className="setlist-builder-heading">Service & Section</div><p className="setlist-builder-subtext">Only services and sections assigned to you are available here. Morning Worship and Offering can each have their own set list, and a Praise & Worship assignment has two separate slots: Praise and Worship.</p>
          <div className="form-row"><label className="form-label">Service</label><select className="form-select" value={serviceId} onChange={e => setServiceId(e.target.value)}><option value="">Select a service…</option>{futureServices.map(service => <option key={service.id} value={service.id}>{service.dateStr}</option>)}</select></div>
          {serviceId && <div className="form-row"><label className="form-label">Assigned section</label>{availableSections.length ? <div className="setlist-section-grid">{availableSections.map(item => {
              const occupied = publishedForSection(item)
              return <button key={item} type="button" disabled={!!occupied} className={section === item ? 'active' : ''} onClick={() => setSection(item)}>{item}{occupied ? <small>Set list already published</small> : null}</button>
            })}</div> : <div className="setlist-info-card">You are not assigned to a set-list section for this service.</div>}</div>}
          <div className="form-row"><label className="form-label">Set list title <span className="optional">(optional)</span></label><input className="form-input" value={title} onChange={e => setTitle(e.target.value)} placeholder={section ? `${section} Set List` : 'Sunday set list'} /></div>
        </>}

        {step === 2 && <>
          <div className="setlist-builder-heading">Add Songs</div><p className="setlist-builder-subtext">Choose from the Song Library or add a song just for this set list.</p>
          <div className="setlist-mode-tabs"><button type="button" className={songMode === 'library' ? 'active' : ''} onClick={() => { setSongMode('library'); setEditingSong(null) }}>Library</button><button type="button" className={songMode === 'setlist' ? 'active' : ''} onClick={() => setSongMode('setlist')}>Set List Only</button></div>
          {songMode === 'library' ? <><div className="search-wrap" style={{ marginBottom: 12 }}><svg className="search-ico" viewBox="0 0 24 24"><path d="M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z"/></svg><input className="search-input" value={songQuery} onChange={e => setSongQuery(e.target.value)} placeholder="Search your library…" /></div><div className="setlist-library-list">{filteredLibrary.map(song => { const added = selectedSongs.some(item => item.songId === song.id); return <button type="button" key={song.id} className="setlist-library-row" onClick={() => addLibrarySong(song)} disabled={added}><div className="setlist-library-art" style={{ background: song.color || 'var(--accent)' }}>♫</div><div><strong>{song.title}</strong><span>{[song.author, song.youtubeUrl ? 'Link available' : 'Library song'].filter(Boolean).join(' · ')}</span></div><span>{added ? '✓' : '+'}</span></button> })}</div></> : <SetlistOnlySongForm key={editingSong?.uid || 'new'} song={editingSong} onAdd={saveSetlistSong} onCancel={() => setEditingSong(null)} />}
          {selectedSongs.length > 0 && <div className="setlist-selected-wrap"><div className="between"><span className="form-label">Current set ({selectedSongs.length})</span><small>Drag to reorder</small></div><DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}><SortableContext items={selectedSongs.map(item => item.uid)} strategy={verticalListSortingStrategy}>{selectedSongs.map((item, index) => <SortableSong key={item.uid} item={item} index={index} onRemove={removeSong} onEdit={editSetlistSong} />)}</SortableContext></DndContext></div>}
        </>}

        {step === 3 && <>
          <div className="setlist-builder-heading">Set Settings</div><p className="setlist-builder-subtext">Key and tempo apply to the whole set. Choose an optional AGM loop from the shared Loop Player library.</p>
          <div className="form-row"><label className="form-label">Set key <span className="optional">(optional)</span></label><div className="setlist-key-grid">{KEYS.map(key => <button type="button" key={key} className={setKey === key ? 'active' : ''} onClick={() => setSetKey(setKey === key ? '' : key)}>{key}</button>)}</div></div>
          <div className="form-row"><label className="form-label">Set tempo <span className="optional">(optional)</span></label><input className="form-input" type="number" inputMode="numeric" value={tempo} onChange={e => setTempo(e.target.value)} placeholder="e.g. 72 BPM" /></div>
          <div className="form-row"><label className="form-label">Loop track <span className="optional">(optional)</span></label><select className="form-select" value={loopSrc} onChange={e => { const src=e.target.value; const loop=loops.find(item=>item.src===src); setLoopSrc(src); setLoopName(loop?.name||'') }}><option value="">No loop</option>{loops.map(loop => <option key={loop.src} value={loop.src}>{loop.name}{loop.bpm ? ` · ${loop.bpm} BPM` : ''}{loop.key ? ` · ${loop.key}` : ''}</option>)}</select><small className="setlist-loop-help">Loops come from the same AGM Loop Player library under More → Tools.</small></div>
          <div className="form-row" style={{ marginTop: 16 }}><label className="form-label">Team notes <span className="optional">(optional)</span></label><textarea className="form-textarea" rows={3} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Add reminders for the team…" /></div>
          <div className="setlist-submission-media-form"><span className="form-label">Set list media <span className="optional">(optional)</span></span><p>Attach a team file or voice memo. These are only shown when viewing this set list and are not added to the Song Library.</p><SongMediaFields attachment={attachment} voiceMemo={voiceMemo} onAttachmentChange={setAttachment} onVoiceMemoChange={setVoiceMemo} /></div>
        </>}

        {step === 4 && <>
          <div className="setlist-review-hero"><div><strong>{selectedService?.dateStr || editing?.serviceDateStr}</strong><span>{section}</span></div><span>{selectedSongs.length} songs</span></div>
          <div className="setlist-review-settings"><div><span>Key</span><strong>{setKey || '—'}</strong></div><div><span>Tempo</span><strong>{tempo ? `${tempo} BPM` : '—'}</strong></div><div><span>Loop</span><strong>{loopName || 'None'}</strong></div></div>
          <div className="setlist-view-list">{selectedSongs.map((song, index) => <div className="setlist-view-song" key={song.uid}><span>{index + 1}</span><div><strong>{song.title}</strong><small>{[song.author, songSourceLabel(song)].filter(Boolean).join(' · ')}</small></div>{song.link && <a href={song.link} target="_blank" rel="noreferrer">↗</a>}</div>)}</div>
          {saveError && <div className="setlist-error">{saveError}</div>}
        </>}

        <div className="setlist-builder-footer">
          {step > 1 && <button className="btn-secondary" type="button" disabled={busy} onClick={() => { setEditingSong(null); setStep(value => value - 1) }}>Back</button>}
          {(() => {
            const savingLabel = uploadPct != null ? `Uploading… ${uploadPct}%` : 'Saving…'
            return step < 4 ? <button className="btn-primary" type="button" disabled={!canGoNext} onClick={() => setStep(value => value + 1)}>Next</button> : isPublished(editing?.status) ? <button className="btn-primary" type="button" disabled={busy} onClick={() => save('published')}>{busy ? savingLabel : 'Save Changes'}</button> : <><button className="btn-secondary" type="button" disabled={busy} onClick={() => save('draft')}>{busy ? savingLabel : 'Save Draft'}</button><button className="btn-primary" type="button" disabled={busy} onClick={() => save('published')}>{busy ? savingLabel : 'Publish Set List'}</button></>
          })()}
        </div>
      </BottomSheet>

      {viewing && <SetlistViewer setlist={viewing} onClose={() => setViewing(null)} canEdit={canManageItem(viewing)} onEdit={() => { const item = viewing; setViewing(null); openEdit(item) }} onDelete={() => handleDelete(viewing)} />}
    </>
  )
}
