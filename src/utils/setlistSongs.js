// One-off songs belong to the setlist document, never the songs collection.
export const isSetlistOnlySong = song => song.source === 'setlist'
export const songSourceLabel = song => isSetlistOnlySong(song) ? 'Set list only' : 'Library song'

export function createSetlistSong(data, uid = globalThis.crypto.randomUUID()) {
  return {
    uid: uid.startsWith('setlist-') ? uid : `setlist-${uid}`,
    source: 'setlist',
    title: data.title.trim(),
    author: data.author.trim(),
    tags: data.tag ? [data.tag] : [],
    notes: data.notes.trim(),
    sections: data.sections
      .map(({ label, chords, lyrics }) => ({ label: label.trim(), chords: chords.trim(), lyrics: lyrics.trim() }))
      .filter(section => section.lyrics || section.chords),
    link: data.videoId ? `https://www.youtube.com/watch?v=${encodeURIComponent(data.videoId)}` : null,
    youtubeVideoId: data.videoId || null,
    attachment: data.attachment || null,
    voiceMemo: data.voiceMemo || null,
  }
}

// Files stay in memory until Save Draft / Publish, and only uploaded metadata
// (not File objects) is persisted in Firestore.
export async function prepareSetlistSong(song, upload) {
  if (!isSetlistOnlySong(song)) return song
  const resolveMedia = media => media instanceof Blob ? upload(media) : Promise.resolve(media || null)
  const [attachment, voiceMemo] = await Promise.all([
    resolveMedia(song.attachment), resolveMedia(song.voiceMemo),
  ])
  return { ...song, attachment, voiceMemo }
}
