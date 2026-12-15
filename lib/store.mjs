import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,chmodSync} from 'node:fs';
import {join} from 'node:path';
export class Store{
 constructor(dir){mkdirSync(dir,{recursive:true,mode:0o700});this.db=new DatabaseSync(join(dir,'fulfilment.sqlite'));chmodSync(join(dir,'fulfilment.sqlite'),0o600);this.db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS artworks(id TEXT PRIMARY KEY,metadata TEXT NOT NULL); CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,hash TEXT NOT NULL,payload TEXT NOT NULL,remote_id TEXT,created TEXT NOT NULL); CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,payload TEXT NOT NULL,created TEXT NOT NULL);`);}
 artwork(id){const r=this.db.prepare('SELECT metadata FROM artworks WHERE id=?').get(id);return r?JSON.parse(r.metadata):null;}
 saveArtwork(id,meta){this.db.prepare('INSERT INTO artworks VALUES(?,?)').run(id,JSON.stringify(meta));}
 order(id){const r=this.db.prepare('SELECT * FROM orders WHERE id=?').get(id);return r?{...r,payload:JSON.parse(r.payload)}:null;}
 reserve(id,hash,payload){this.db.prepare('INSERT OR IGNORE INTO orders VALUES(?,?,?,NULL,?)').run(id,hash,JSON.stringify(payload),new Date().toISOString());return this.order(id);}
 remote(id,remote){this.db.prepare('UPDATE orders SET remote_id=? WHERE id=?').run(remote,id);}
 event(id,payload){return this.db.prepare('INSERT OR IGNORE INTO events VALUES(?,?,?)').run(id,JSON.stringify(payload),new Date().toISOString()).changes>0;}
 close(){this.db.close();}
}
