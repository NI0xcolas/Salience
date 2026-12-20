// Only these fields may enter shared context. Never index raw mission JSON,
// events (including operator notes), review reasons, or execution checkpoints.
function missionText(m) {
  return [
    m.brief, m.summary, m.decision?.question, m.answer,
    ...m.evidence.flatMap(e => [e.label, e.text, e.url])
  ].filter(Boolean).join('\n')
}

const fields = ['title','brief','summary','decision','answer','evidence','status']
const columns = `coalesce(d.mission,d.id) AS id, d.project, d.title,
  CASE WHEN d.mission IS NULL THEN 'memory' ELSE 'mission' END AS kind`

export class Memory {
  constructor(db, fullText = db.prepare("SELECT sqlite_compileoption_used('ENABLE_FTS5') AS ok").get().ok) {
    this.db=db
    this.fullText=fullText
    db.exec(`
      CREATE TABLE IF NOT EXISTS documents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project INTEGER NOT NULL REFERENCES projects(id),
        mission INTEGER UNIQUE REFERENCES missions(id),
        title TEXT NOT NULL, body TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS by_project ON documents(project,mission);
    `)
    // One-time projection for v0.3 installations. The original documents stay intact.
    if (!db.prepare("SELECT 1 FROM settings WHERE k='documents-v1'").get()) {
      for (const row of db.prepare('SELECT id,project,doc FROM missions').iterate()) {
        this.index({...JSON.parse(row.doc), id:row.id, project:row.project})
      }
      db.exec("INSERT INTO settings VALUES('documents-v1','1')")
    }
    if (!fullText) {
      db.exec("DELETE FROM settings WHERE k='search-v1'")
      return
    }
    // External content avoids a second copy of the evidence. Temporary triggers
    // are connection-local so the database also opens on SQLite without FTS5.
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(title,body,content='documents');
      CREATE TEMP TRIGGER search_add AFTER INSERT ON documents BEGIN
        INSERT INTO search(rowid,title,body) VALUES(new.id,new.title,new.body);
      END;
      CREATE TEMP TRIGGER search_remove AFTER DELETE ON documents BEGIN
        INSERT INTO search(search,rowid,title,body) VALUES('delete',old.id,old.title,old.body);
      END;
      CREATE TEMP TRIGGER search_edit AFTER UPDATE ON documents BEGIN
        INSERT INTO search(search,rowid,title,body) VALUES('delete',old.id,old.title,old.body);
        INSERT INTO search(rowid,title,body) VALUES(new.id,new.title,new.body);
      END;
    `)
    if (!db.prepare("SELECT 1 FROM settings WHERE k='search-v1'").get()) {
      db.exec("INSERT INTO search(search) VALUES('rebuild'); INSERT INTO settings VALUES('search-v1','1')")
    }
  }

  index(m,change) {
    if (change && !fields.some(field=>Object.hasOwn(change,field))) return
    if (m.status==='queued' || m.status==='running') {
      if (change?.status) this.db.prepare('DELETE FROM documents WHERE mission=?').run(m.id)
      return
    }
    this.db.prepare(`INSERT INTO documents(project,mission,title,body) VALUES(?,?,?,?)
      ON CONFLICT(mission) DO UPDATE SET title=excluded.title, body=excluded.body`)
      .run(m.project,m.id,m.title,missionText(m))
  }

  remember(project,title,body) {
    if (typeof title!=='string' || !title.trim() || title.length>120 ||
        typeof body!=='string' || !body.trim() || body.length>4000) throw new Error('Check the memory title and text.')
    const result=this.db.prepare('INSERT INTO documents(project,title,body) VALUES(?,?,?)')
      .run(project,title.trim(),body.trim())
    return {id:Number(result.lastInsertRowid),project,kind:'memory',title:title.trim(),body:body.trim()}
  }

  forget(project,id) {
    const result=this.db.prepare('DELETE FROM documents WHERE project=? AND id=? AND mission IS NULL').run(project,id)
    if (!result.changes) throw new Error('Memory missing.')
  }

  recall(project,query,limit) {
    if (typeof query!=='string' || query.length>16000 || !Number.isSafeInteger(limit) || limit<1) {
      throw new Error('Invalid memory search.')
    }
    limit=Math.min(limit,50)
    // Users supply ordinary text. Search operators and quoting never reach MATCH.
    const words=new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu))
    // A long assignment can start with generic instructions. Give longer,
    // more specific words a chance to match even near the end of the brief.
    const terms=[...words].sort((a,b)=>b.length-a.length).slice(0,12)
    const tail='d.mission IS NULL DESC, d.id DESC LIMIT ?'
    if (!terms.length) {
      if (query.trim()) return []
      return this.db.prepare(`SELECT ${columns}, substr(d.body,1,4000) AS body
        FROM documents d WHERE d.project=? ORDER BY ${tail}`).all(project,limit)
    }
    if (this.fullText) {
      const match=terms.map(s=>`"${s}"*`).join(' OR ')
      // Start from ranked hits. A project-first plan repeats the full-text
      // search for every document, even when only a few hits are requested.
      return this.db.prepare(`SELECT ${columns}, CASE WHEN d.mission IS NULL THEN d.body
          ELSE substr(snippet(search,1,'','',' … ',48),1,4000) END AS body
        FROM search CROSS JOIN documents d ON d.id=search.rowid
        WHERE d.project=? AND search MATCH ? AND rank MATCH 'bm25(4.0,1.0)'
        ORDER BY rank LIMIT ?`).all(project,match,limit)
    }
    const score=terms.map(()=>"(instr(lower(d.title||' '||d.body),?)>0)").join('+')
    return this.db.prepare(`SELECT ${columns}, substr(d.body,1,4000) AS body FROM documents d
      WHERE d.project=? AND (${score})>0 ORDER BY (${score}) DESC, ${tail}`)
      .all(project,...terms,...terms,limit)
  }
}
