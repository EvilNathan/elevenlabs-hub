import { useEffect, useState } from 'react';
import { History as HistoryIcon, Trash2, Play, Pause, Download, Eraser, Repeat } from 'lucide-react';
import type { HistoryEntry } from '../types';
import { extFromFormat, formatNumber, timeAgo } from '../constants';
import { getAudio } from '../idb';

export default function History({
  entries, onClear, onDelete,
}: {
  entries: HistoryEntry[];
  onClear: () => void;
  onDelete: (id: string) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [missingAudio, setMissingAudio] = useState(false);
  const [limit, setLimit] = useState(30);

  useEffect(() => {
    return () => { if (audioUrl) URL.revokeObjectURL(audioUrl); };
  }, [audioUrl]);

  async function togglePlay(entry: HistoryEntry) {
    if (openId === entry.id) { setOpenId(null); return; }
    const blob = await getAudio(entry.id);
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    if (blob) {
      setAudioUrl(URL.createObjectURL(blob));
      setMissingAudio(false);
    } else {
      setAudioUrl(null);
      setMissingAudio(true);
    }
    setOpenId(entry.id);
  }

  function download(entry: HistoryEntry) {
    if (openId === entry.id && audioUrl) {
      const a = document.createElement('a');
      a.href = audioUrl;
      a.download = `tts-${entry.voiceName.replace(/\s+/g, '-').toLowerCase()}-${entry.id.slice(0, 6)}.${extFromFormat(entry.format)}`;
      a.click();
    }
  }

  const totalChars = entries.reduce((s, e) => s + e.chars, 0);

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <div className="card-title"><HistoryIcon size={18} color="var(--accent)" /> Riwayat Generate</div>
          <div className="card-desc">
            {entries.length ? `${entries.length} hasil · ${formatNumber(totalChars)} karakter total. Audio tersimpan di browser (IndexedDB) dan bisa diputar ulang.` : 'Hasil generate akan muncul di sini.'}
          </div>
        </div>
        {entries.length > 0 && (
          <div className="card-head-right">
            <button className="btn sm danger" onClick={onClear}><Eraser size={14} /> Bersihkan</button>
          </div>
        )}
      </div>

      {entries.length === 0 ? (
        <div className="empty-state">
          <HistoryIcon size={32} />
          <div>Belum ada hasil. Generate suara pertamamu dari panel di atas.</div>
        </div>
      ) : (
        <div>
          {entries.slice(0, limit).map((e) => {
            const open = openId === e.id;
            const playing = open && audioUrl;
            return (
              <div key={e.id} className="history-row">
                <button
                  className="voice-play" style={{ marginTop: 2 }}
                  onClick={() => togglePlay(e)}
                  title={open ? 'Tutup player' : 'Putar audio'}
                >
                  {open && playing ? <Pause size={14} /> : <Play size={14} />}
                </button>
                <div className="grow">
                  <div className="history-text" title={e.text}>{e.text}</div>
                  <div className="history-meta">
                    <span>{e.voiceName}</span>
                    <span>·</span><span>{e.modelId}</span>
                    {e.languageCode && e.languageCode !== 'auto' && <><span>·</span><span>bahasa {e.languageCode}</span></>}
                    <span>·</span><span>{formatNumber(e.chars)} char</span>
                    <span>·</span><span className="mono">{e.tokenMasked}</span>
                    {e.partLabel && <span className="chip accent" style={{ fontSize: 11 }}>{e.partLabel}</span>}
                    {e.rotated && <span className="chip warn" style={{ fontSize: 11 }}><Repeat size={11} /> auto-rotate</span>}
                    <span>·</span><span>{timeAgo(e.createdAt)}</span>
                  </div>
                  {open && (
                    <div className="mt-8">
                      {audioUrl ? (
                        <div className="flex-row">
                          <Play size={14} color="var(--accent)" />
                          <audio src={audioUrl} controls style={{ flex: 1, minWidth: 200, height: 36 }} />
                          <button className="btn sm" onClick={() => download(e)}><Download size={14} /> MP3</button>
                        </div>
                      ) : missingAudio ? (
                        <div className="small" style={{ color: 'var(--amber)' }}>Audio tidak ditemukan di penyimpanan browser ini (mungkin dibersihkan). Metadata tetap tersimpan.</div>
                      ) : (
                        <div className="small dim">Memuat audio…</div>
                      )}
                      <button className="icon-btn danger mt-8" title="Hapus dari riwayat" onClick={() => onDelete(e.id)}><Trash2 size={14} /></button>
                    </div>
                  )}
                </div>
                {!open && (
                  <button className="icon-btn danger" title="Hapus dari riwayat" onClick={() => onDelete(e.id)}><Trash2 size={14} /></button>
                )}
              </div>
            );
          })}
          {entries.length > limit && (
            <button type="button" className="btn sm block" onClick={() => setLimit((v) => v + 60)}>
              Tampilkan lebih banyak ({entries.length - limit} riwayat lagi)
            </button>
          )}
        </div>
      )}
    </section>
  );
}
