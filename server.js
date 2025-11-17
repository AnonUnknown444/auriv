const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve admin.html explicitly to avoid "Cannot GET /admin.html" when static lookup fails
app.get('/admin.html', (req, res) => {
	try{
		return res.sendFile(path.join(__dirname, 'admin.html'));
	}catch(e){ return res.status(500).send('Error'); }
});

// Handle CORS preflight and simple OPTIONS responses for our API
app.options('/api/post', cors());
app.options('/api/posts', cors());
app.options('/api/dm', cors());

// Configurable paths for deployments
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(DATA_DIR, 'uploads');
const POSTS_FILE = process.env.POSTS_FILE || path.join(DATA_DIR, 'posts.json');
const PROFILES_DIR = process.env.PROFILES_DIR || path.join(DATA_DIR, 'profiles');
const DMS_FILE = process.env.DMS_FILE || path.join(DATA_DIR, 'dms.json');

// Ensure directories exist
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
if (!fs.existsSync(POSTS_FILE)) fs.writeFileSync(POSTS_FILE, '[]', 'utf8');
if (!fs.existsSync(PROFILES_DIR)) fs.mkdirSync(PROFILES_DIR, { recursive: true });
if (!fs.existsSync(DMS_FILE)) fs.writeFileSync(DMS_FILE, '[]', 'utf8');
if (!fs.existsSync(MODS_FILE)) fs.writeFileSync(MODS_FILE, '[]', 'utf8');

// Multer setup
const storage = multer.diskStorage({
	destination: (req, file, cb) => cb(null, UPLOADS_DIR),
	filename: (req, file, cb) => {
		const ext = path.extname(file.originalname);
		const name = `${Date.now()}-${Math.random().toString(36).slice(2,9)}${ext}`;
		cb(null, name);
	}
});
// Allow large uploads up to 4GB for video; images will be smaller but we accept up to this limit.
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024 * 1024; // 4GB
const upload = multer({ storage, limits: { fileSize: MAX_UPLOAD_BYTES } });

// API routes will be defined below

// Method Not Allowed handler for POST endpoint if wrong method used
app.all('/api/post', (req, res, next) => {
	if (req.method !== 'POST') {
		return res.status(405).json({ ok: false, error: 'Method Not Allowed. Use POST for /api/post' });
	}
	next();
});

// Serve static files (index.html, style.css) after API routes

app.use('/uploads', express.static(UPLOADS_DIR));
app.use('/', express.static(__dirname));

// Helper: map file extension to simple mime type
function mimeForFilename(name){
	const ext = (path.extname(name) || '').toLowerCase();
	if (ext === '.mp4') return 'video/mp4';
	if (ext === '.webm') return 'video/webm';
	if (ext === '.ogg' || ext === '.ogv') return 'video/ogg';
	if (ext === '.mov') return 'video/quicktime';
	if (ext === '.png') return 'image/png';
	if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
	if (ext === '.gif') return 'image/gif';
	return 'application/octet-stream';
}

// Stream media files with support for Range requests (used for video playback)
app.get('/media/:file', (req, res) => {
	try{
		const file = req.params.file;
		if (!file || path.basename(file) !== file) return res.status(400).send('Invalid file');
		const full = path.join(UPLOADS_DIR, file);
		if (!fs.existsSync(full)) return res.status(404).send('Not found');
		const stat = fs.statSync(full);
		const total = stat.size;
		const range = req.headers.range;
		const contentType = mimeForFilename(file);
		if (range){
			const match = range.match(/bytes=(\d*)-(\d*)/);
			if (!match) return res.status(416).send('Invalid range');
			const start = match[1] ? parseInt(match[1],10) : 0;
			const end = match[2] ? parseInt(match[2],10) : (total - 1);
			if (start >= total || end >= total) return res.status(416).send('Range Not Satisfiable');
			res.status(206);
			res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
			res.setHeader('Accept-Ranges', 'bytes');
			res.setHeader('Content-Length', (end - start) + 1);
			res.setHeader('Content-Type', contentType);
			const stream = fs.createReadStream(full, { start, end });
			stream.pipe(res);
		} else {
			res.status(200);
			res.setHeader('Content-Length', total);
			res.setHeader('Content-Type', contentType);
			const stream = fs.createReadStream(full);
			stream.pipe(res);
		}
	}catch(e){ console.error('media stream failed', e); return res.status(500).send('Server error'); }
});

// Debug: list uploaded files with sizes and URLs
app.get('/debug/uploads', (req, res) => {
	try{
		const files = fs.readdirSync(UPLOADS_DIR).filter(f=>f && f.length).map(f=>{
			const full = path.join(UPLOADS_DIR, f);
			try{ const st = fs.statSync(full); return { name: f, url: '/uploads/' + f, size: st.size, mtime: st.mtimeMs }; }catch(e){ return { name: f, url: '/uploads/' + f }; }
		});
		return res.json({ ok:true, files });
	}catch(e){ console.error('debug uploads failed', e); return res.status(500).json({ ok:false, error: String(e && e.message) }); }
});

// --- Admin helpers and endpoints ---
const ADMIN_FILE = path.join(DATA_DIR, 'admin.json');
const MODS_FILE = path.join(DATA_DIR, 'mods.json');
const crypto = require('crypto');

function readAdmin(){
	try{ return JSON.parse(fs.readFileSync(ADMIN_FILE,'utf8')); }catch(e){ return null; }
}
function writeAdmin(obj){ fs.writeFileSync(ADMIN_FILE, JSON.stringify(obj, null, 2), 'utf8'); }

function hashPassword(password, salt, iterations=100000){
	const s = salt || crypto.randomBytes(16).toString('hex');
	const hash = crypto.pbkdf2Sync(String(password), s, iterations, 64, 'sha512').toString('hex');
	return { salt: s, hash, iterations };
}

function parseCookies(req){
	const header = req.headers.cookie || '';
	return header.split(';').map(c=>c.trim()).filter(Boolean).reduce((acc,c)=>{ const [k,v]=c.split('='); acc[k]=v; return acc; }, {});
}

function requireAdmin(req,res){
	const admin = readAdmin();
	if (!admin || !admin.token) return false;
	const cookies = parseCookies(req);
	if (!cookies.auriv_admin) return false;
	return cookies.auriv_admin === admin.token;
}

// Helper to set cookies with secure defaults
function setCookie(res, key, value, opts={}){
	const maxAge = opts.maxAge || 60*60*24*30; // 30 days
	const parts = [];
	parts.push(`${key}=${value}`);
	parts.push('HttpOnly');
	parts.push('Path=/');
	parts.push(`Max-Age=${maxAge}`);
	// Use Strict sameSite for admin cookies
	parts.push('SameSite=Strict');
	// Add Secure when in production or when explicitly requested
	if (process.env.ADMIN_COOKIE_SECURE === '1' || process.env.NODE_ENV === 'production') parts.push('Secure');
	res.setHeader('Set-Cookie', parts.join('; '));
}

function readMods(){
	try{ return JSON.parse(fs.readFileSync(MODS_FILE,'utf8')) || []; }catch(e){ return []; }
}
function writeMods(arr){ fs.writeFileSync(MODS_FILE, JSON.stringify(arr, null, 2), 'utf8'); }

function requireModerator(req){
	try{
		const mods = readMods(); if (!mods || !mods.length) return false;
	const cookies = parseCookies(req); if (!cookies.auriv_mod) return false;
	const token = cookies.auriv_mod;
		return mods.some(m=>m.token === token);
	}catch(e){ return false; }
}

// Signup: only allowed if no admin exists yet
app.post('/admin/signup', (req,res)=>{
	try{
		if (readAdmin()) return res.status(403).json({ ok:false, error: 'Admin already exists' });
		const { username='admin', password } = req.body || {};
		if (!password) return res.status(400).json({ ok:false, error: 'Password required' });
		const p = hashPassword(password);
		const token = crypto.randomBytes(24).toString('hex');
		const admin = { username: String(username).slice(0,80), salt: p.salt, hash: p.hash, iterations: p.iterations, token };
		writeAdmin(admin);
	// set cookie (secure flags applied by helper)
	setCookie(res, 'auriv_admin', token);
		return res.json({ ok:true });
	}catch(e){ console.error(e); return res.status(500).json({ ok:false, error:'Signup failed' }); }
});

app.post('/admin/login', (req,res)=>{
	try{
		const admin = readAdmin();
		if (!admin) return res.status(404).json({ ok:false, error: 'No admin account' });
		const { password } = req.body || {};
		if (!password) return res.status(400).json({ ok:false, error: 'Password required' });
		const p = hashPassword(password, admin.salt, admin.iterations);
		if (p.hash !== admin.hash) return res.status(401).json({ ok:false, error: 'Invalid credentials' });
		// generate new token
		const token = crypto.randomBytes(24).toString('hex');
		admin.token = token; writeAdmin(admin);
	setCookie(res, 'auriv_admin', token);
		return res.json({ ok:true });
	}catch(e){ console.error(e); return res.status(500).json({ ok:false, error:'Login failed' }); }
});

// Moderator management (admin-only)
app.post('/admin/modsignup', (req,res)=>{
	try{
		if (!requireAdmin(req)) return res.status(403).json({ ok:false, error:'Forbidden' });
		const { username='mod', password } = req.body || {};
		if (!password || !username) return res.status(400).json({ ok:false, error:'username and password required' });
		const mods = readMods();
		if (mods.find(m=>m.username === username)) return res.status(400).json({ ok:false, error:'Moderator exists' });
		const p = hashPassword(password);
		const token = crypto.randomBytes(24).toString('hex');
		const mod = { username: String(username).slice(0,80), salt: p.salt, hash: p.hash, iterations: p.iterations, token };
		mods.push(mod); writeMods(mods);
		return res.json({ ok:true });
	}catch(e){ console.error(e); return res.status(500).json({ ok:false, error:'Create failed' }); }
});

app.post('/admin/modlogin', (req,res)=>{
	try{
		const { username, password } = req.body || {};
		if (!username || !password) return res.status(400).json({ ok:false, error:'username and password required' });
		const mods = readMods(); const mod = mods.find(m=>m.username === username);
		if (!mod) return res.status(404).json({ ok:false, error:'No moderator account' });
		const p = hashPassword(password, mod.salt, mod.iterations);
		if (p.hash !== mod.hash) return res.status(401).json({ ok:false, error: 'Invalid credentials' });
		// generate new token
		const token = crypto.randomBytes(24).toString('hex');
		mod.token = token; writeMods(mods);
	setCookie(res, 'auriv_mod', token);
		return res.json({ ok:true });
	}catch(e){ console.error(e); return res.status(500).json({ ok:false, error:'Login failed' }); }
});

app.post('/admin/modlogout', (req,res)=>{
	try{
		const cookies = parseCookies(req); const token = cookies.aulac_mod;
		if (token){ const mods = readMods(); const m = mods.find(x=>x.token===token); if (m){ delete m.token; writeMods(mods); } }
	res.setHeader('Set-Cookie', `auriv_mod=; HttpOnly; Path=/; Max-Age=0; SameSite=Strict` + (process.env.ADMIN_COOKIE_SECURE==='1' || process.env.NODE_ENV==='production' ? '; Secure' : ''));
		return res.json({ ok:true });
	}catch(e){ return res.status(500).json({ ok:false }); }
});

app.get('/admin/mods', (req,res)=>{
	if (!requireAdmin(req)) return res.status(403).json({ ok:false, error:'Forbidden' });
	try{ const mods = readMods().map(m=>({ username: m.username })); return res.json({ ok:true, mods }); }catch(e){ return res.status(500).json({ ok:false, error:'Read failed' }); }
});

app.post('/admin/logout', (req,res)=>{
	try{
		const admin = readAdmin();
		if (admin){ delete admin.token; writeAdmin(admin); }
	// clear cookie
	res.setHeader('Set-Cookie', `auriv_admin=; HttpOnly; Path=/; Max-Age=0; SameSite=Strict` + (process.env.ADMIN_COOKIE_SECURE==='1' || process.env.NODE_ENV==='production' ? '; Secure' : ''));
		return res.json({ ok:true });
	}catch(e){ return res.status(500).json({ ok:false }); }
});

app.get('/admin/check', (req,res)=>{
	try{ const isAdmin = requireAdmin(req); const isMod = requireModerator(req); return res.json({ ok: (isAdmin||isMod), admin: !!isAdmin, mod: !!isMod }); }catch(e){ return res.json({ ok:false }); }
});

// Members count endpoint: returns counts for admin, moderators, and profiles
app.get('/api/members', (req, res) => {
	try{
		const admin = readAdmin();
		const mods = readMods() || [];
		let profiles = [];
		try{ profiles = fs.readdirSync(PROFILES_DIR).filter(f=>f.endsWith('.json')).map(f=>f.replace(/\.json$/,'')); }catch(e){}
		return res.json({ ok:true, adminExists: !!admin, adminCount: admin ? 1 : 0, moderatorCount: mods.length, profileCount: profiles.length, totalMembers: (admin ? 1 : 0) + mods.length + profiles.length });
	}catch(e){ console.error('members count failed', e); return res.status(500).json({ ok:false, error:'Members count failed' }); }
});

// Debug route (development only): returns cookies and admin/mod state as the server sees them.
app.get('/admin/debug', (req, res) => {
	try{
		const cookies = parseCookies(req);
		const adminExists = !!readAdmin();
		const mods = readMods().map(m => ({ username: m.username, hasToken: !!m.token }));
		const isAdmin = requireAdmin(req);
		const isMod = requireModerator(req);
	return res.json({ ok: true, adminExists, cookies: { auriv_admin: cookies.auriv_admin || null, auriv_mod: cookies.auriv_mod || null }, isAdmin, isMod, mods });
	}catch(e){ console.error('Debug route failed', e); return res.status(500).json({ ok:false, error:'Debug route failed' }); }
});

// Read raw site (admin only)
app.get('/admin/site', (req,res)=>{
	if (!requireAdmin(req)) return res.status(403).json({ ok:false, error:'Forbidden' });
	try{ const txt = fs.readFileSync(path.join(__dirname,'index.html'),'utf8'); return res.json({ ok:true, content: txt }); }catch(e){ return res.status(500).json({ ok:false, error:'Read failed' }); }
});

// Voting endpoint: expects { postId, delta } where delta is +1 or -1
app.post('/api/vote', express.json(), (req,res)=>{
	try{
		const postId = req.body && req.body.postId;
		const delta = Number(req.body && req.body.delta) || 0;
		if (!postId || (delta !== 1 && delta !== -1)) return res.status(400).json({ ok:false, error:'postId and delta(+1 or -1) required' });
		const posts = readPosts(); const idx = posts.findIndex(p=>String(p.id) === String(postId));
		if (idx === -1) return res.status(404).json({ ok:false, error:'Post not found' });
		const p = posts[idx];
		if (!p.meta) p.meta = {};
		p.meta.votes = p.meta.votes || 0;
		p.meta.likes = p.meta.likes || 0;
		p.meta.dislikes = p.meta.dislikes || 0;
		if (delta === 1){ p.meta.likes += 1; p.meta.votes += 1; }
		else { p.meta.dislikes += 1; p.meta.votes -= 1; }

		// Immediate removal condition: too many dislikes (configurable)
		const IMMEDIATE_DISLIKE_THRESHOLD = process.env.IMMEDIATE_DISLIKE_THRESHOLD ? Number(process.env.IMMEDIATE_DISLIKE_THRESHOLD) : 10;
		if (p.meta.dislikes >= IMMEDIATE_DISLIKE_THRESHOLD && p.meta.dislikes > (p.meta.likes * 2 + 2)){
			// delete media files associated
			try{ if (p.video){ const fp = path.join(UPLOADS_DIR, path.basename(p.video)); if (fs.existsSync(fp)) fs.unlinkSync(fp); } if (p.image){ const fp2 = path.join(UPLOADS_DIR, path.basename(p.image)); if (fs.existsSync(fp2)) fs.unlinkSync(fp2); } }catch(e){ console.warn('Failed to delete media on immediate prune', e); }
			const filtered = posts.filter(x=>String(x.id) !== String(postId)); writePosts(filtered);
			return res.json({ ok:true, removed:true });
		}

		posts[idx] = p; writePosts(posts);
		return res.json({ ok:true, meta: p.meta });
	}catch(e){ console.error('Vote failed', e); return res.status(500).json({ ok:false, error:'Vote failed' }); }
});

// Save site edits (admin only). Makes a backup before writing.
app.post('/admin/save-site', express.json({ limit:'2mb' }), (req,res)=>{
	if (!requireAdmin(req)) return res.status(403).json({ ok:false, error:'Forbidden' });
	const content = req.body && req.body.content;
	if (typeof content !== 'string') return res.status(400).json({ ok:false, error:'No content' });
	try{
		const bak = path.join(DATA_DIR, `index.html.bak.${Date.now()}`);
		fs.copyFileSync(path.join(__dirname,'index.html'), bak);
		fs.writeFileSync(path.join(__dirname,'index.html'), content, 'utf8');
		return res.json({ ok:true });
	}catch(e){ console.error(e); return res.status(500).json({ ok:false, error:'Write failed' }); }
});

function readPosts() {
	try {
		return JSON.parse(fs.readFileSync(POSTS_FILE, 'utf8')) || [];
	} catch (e) {
		return [];
	}
}
function writePosts(posts) {
	fs.writeFileSync(POSTS_FILE, JSON.stringify(posts, null, 2), 'utf8');
}

// Purge expired posts (videos) and remove their files. Runs periodically.
function purgeExpiredPosts(){
	try{
		const posts = readPosts();
		const now = Date.now();
		const remaining = [];
		let removed = 0;
		posts.forEach(p => {
			if (p.expires && p.expires < now){
				// delete associated file(s)
				try{
					if (p.video){ const fp = path.join(UPLOADS_DIR, path.basename(p.video)); if (fs.existsSync(fp)) fs.unlinkSync(fp); }
					if (p.image){ const fp2 = path.join(UPLOADS_DIR, path.basename(p.image)); if (fs.existsSync(fp2)) fs.unlinkSync(fp2); }
				}catch(e){ console.warn('Failed to delete expired media', e); }
				removed += 1;
			} else {
				remaining.push(p);
			}
		});
		if (removed > 0){ writePosts(remaining); console.log('Purged', removed, 'expired posts'); }
	}catch(e){ console.error('purgeExpiredPosts failed', e); }
}

// Run purge every minute
setInterval(purgeExpiredPosts, 60 * 1000);

// Periodic cleanup: remove posts with non-positive score older than 1 hour
function cleanupLowScorePosts(){
	try{
		const posts = readPosts(); const now = Date.now();
		const minAge = (60 * 60 * 1000); // 1 hour
		const remaining = [];
		let removed = 0;
		posts.forEach(p=>{
			const score = p.meta && typeof p.meta.votes === 'number' ? p.meta.votes : 0;
			const age = now - (p.ts || 0);
			const topicValid = p.topic && ALLOWED_TOPICS.includes(p.topic);
			if (!topicValid){
				// remove off-topic posts immediately
				try{ if (p.video){ const fp = path.join(UPLOADS_DIR, path.basename(p.video)); if (fs.existsSync(fp)) fs.unlinkSync(fp); } if (p.image){ const fp2 = path.join(UPLOADS_DIR, path.basename(p.image)); if (fs.existsSync(fp2)) fs.unlinkSync(fp2); } }catch(e){ console.warn('Failed to delete media for off-topic post', e); }
				removed += 1; return;
			}
			if (score <= 0 && age > minAge){
				try{ if (p.video){ const fp = path.join(UPLOADS_DIR, path.basename(p.video)); if (fs.existsSync(fp)) fs.unlinkSync(fp); } if (p.image){ const fp2 = path.join(UPLOADS_DIR, path.basename(p.image)); if (fs.existsSync(fp2)) fs.unlinkSync(fp2); } }catch(e){ console.warn('Failed to delete media during low-score cleanup', e); }
				removed += 1;
			} else remaining.push(p);
		});
		if (removed > 0){ writePosts(remaining); console.log('Cleaned low-score posts:', removed); }
	}catch(e){ console.error('cleanupLowScorePosts failed', e); }
}
setInterval(cleanupLowScorePosts, 10 * 60 * 1000); // run every 10 minutes

function readDms(){
    try{ return JSON.parse(fs.readFileSync(DMS_FILE,'utf8')) || []; }catch(e){ return []; }
}
function writeDms(dms){ fs.writeFileSync(DMS_FILE, JSON.stringify(dms, null, 2), 'utf8'); }

app.get('/api/posts', (req, res) => {
	try {
		const topic = req.query.topic ? String(req.query.topic).trim() : null;
		let posts = readPosts();
		// filter out expired posts (videos)
		const now = Date.now();
		posts = posts.filter(p => !(p.expires && p.expires < now));
		if (topic) {
			// filter posts by exact topic (case-insensitive)
			const t = topic.toLowerCase();
			posts = posts.filter(p => p.topic && String(p.topic).toLowerCase() === t);
		}
		posts.sort((a,b) => (b.ts || 0) - (a.ts || 0));
		// Do not expose delete tokens in the public posts API
		const safe = posts.map(p => { const c = Object.assign({}, p); if (c.deleteToken) delete c.deleteToken; return c; });
		res.json(safe.slice(0, 200));
	} catch (e) {
		res.status(500).json({ ok: false, error: 'Failed to read posts' });
	}
});

// Admin/moderator actions: delete post by id
app.post('/admin/delete-post', express.json(), (req,res)=>{
	if (!requireAdmin(req) && !requireModerator(req)) return res.status(403).json({ ok:false, error:'Forbidden' });
	const id = req.body && req.body.id;
	if (!id) return res.status(400).json({ ok:false, error:'id required' });
	try{
		const posts = readPosts();
		const filtered = posts.filter(p => String(p.id) !== String(id));
		writePosts(filtered);
		return res.json({ ok:true });
	}catch(e){ console.error('Delete post failed', e); return res.status(500).json({ ok:false, error:'Delete failed' }); }
});

// Allow poster to delete their own post by providing the per-post delete token
app.post('/api/delete', express.json(), (req, res) => {
	try{
		const postId = req.body && req.body.postId;
		const token = req.body && req.body.token;
		if (!postId) return res.status(400).json({ ok:false, error:'postId required' });

		const posts = readPosts();
		const idx = posts.findIndex(p => String(p.id) === String(postId));
		if (idx === -1) return res.status(404).json({ ok:false, error:'Post not found' });

		const post = posts[idx];
		// allow admins/mods to delete without token
		if (requireAdmin(req) || requireModerator(req)){
			// proceed to delete
		} else {
			if (!token || !post.deleteToken || String(token) !== String(post.deleteToken)){
				return res.status(403).json({ ok:false, error:'Invalid delete token' });
			}
		}

		// remove associated media files
		try{
			if (post.video){ const fp = path.join(UPLOADS_DIR, path.basename(post.video)); if (fs.existsSync(fp)) fs.unlinkSync(fp); }
			if (post.image){ const fp2 = path.join(UPLOADS_DIR, path.basename(post.image)); if (fs.existsSync(fp2)) fs.unlinkSync(fp2); }
		}catch(e){ console.warn('Failed to delete media for post delete', e); }

		const filtered = posts.filter(p => String(p.id) !== String(postId));
		writePosts(filtered);
		return res.json({ ok:true });
	}catch(e){ console.error('api delete failed', e); return res.status(500).json({ ok:false, error:'Delete failed' }); }
});

// Delete a DM by id
app.post('/admin/delete-dm', express.json(), (req,res)=>{
	if (!requireAdmin(req) && !requireModerator(req)) return res.status(403).json({ ok:false, error:'Forbidden' });
	const id = req.body && req.body.id; if (!id) return res.status(400).json({ ok:false, error:'id required' });
	try{ const dms = readDms(); const filtered = dms.filter(d=> String(d.id) !== String(id)); writeDms(filtered); return res.json({ ok:true }); }catch(e){ console.error(e); return res.status(500).json({ ok:false, error:'Delete failed' }); }
});

// Delete a profile by id
app.post('/admin/delete-profile', express.json(), (req,res)=>{
	if (!requireAdmin(req) && !requireModerator(req)) return res.status(403).json({ ok:false, error:'Forbidden' });
	const id = req.body && req.body.id; if (!id) return res.status(400).json({ ok:false, error:'id required' });
	try{ const file = path.join(PROFILES_DIR, id + '.json'); if (fs.existsSync(file)) fs.unlinkSync(file); return res.json({ ok:true }); }catch(e){ console.error(e); return res.status(500).json({ ok:false, error:'Delete failed' }); }
});

// Allowed topics (internal values). Keep in sync with client TOPICS.
// Note: empty topic is NOT allowed — posts must select a topic.
const ALLOWED_TOPICS = ['Chatroom','Wibu','Âm Nhạc','Phim Hay','Lịch Sử','Báo','Đồ Ăn','Trò Chơi','Arts','Homework'];

// Always store posts as anonymous (server-enforced)
app.post('/api/post', upload.fields([{ name: 'image', maxCount: 1 }, { name: 'video', maxCount: 1 }]), (req, res) => {
	try{
		const { comment = '', topic = '' } = req.body;
		const topicStr = String(topic || '').trim();
		// Topic is required and must be one of allowed topics
		if (!topicStr || !ALLOWED_TOPICS.includes(topicStr)){
			console.warn('Rejected post with missing/invalid topic:', topicStr);
			return res.status(400).json({ ok:false, error: 'Topic required and must be a valid topic' });
		}

		// Determine if an image or video was uploaded
		let image = null;
		let video = null;
		if (req.files && req.files.image && req.files.image[0]){
			image = `/media/${req.files.image[0].filename}`;
		}
		if (req.files && req.files.video && req.files.video[0]){
			const vf = req.files.video[0];
			// Basic mime-type check
			if (!vf.mimetype || !vf.mimetype.startsWith('video/')){
				// remove file
				try{ fs.unlinkSync(path.join(UPLOADS_DIR, vf.filename)); }catch(e){}
				return res.status(400).json({ ok:false, error: 'Uploaded file is not a video' });
			}
			video = `/media/${vf.filename}`;
			// Log uploaded video info for debugging
			try{
				const full = path.join(UPLOADS_DIR, vf.filename);
				const st = fs.statSync(full);
				console.log('Uploaded video saved:', full, 'size=', st.size, 'mimetype=', vf.mimetype);
			}catch(e){ console.warn('Uploaded video file not found after save', vf.filename, e); }
		}

		const posts = readPosts();
		const post = {
			id: Date.now() + Math.floor(Math.random()*1000),
			name: 'Anonymous',
			comment: String(comment).slice(0,2000),
			topic: String(topic).slice(0,80),
			image,
			video,
			ts: Date.now()
		};

			// generate a per-post delete token so the poster can delete their own post without an account
			try{
				post.deleteToken = crypto.randomBytes(16).toString('hex');
			}catch(e){ post.deleteToken = (Math.random().toString(36).slice(2) + Date.now()); }

		// If this is a video post, set an expiration timestamp (30 minutes)
		if (video){
			post.expires = Date.now() + (30 * 60 * 1000); // 30 minutes
			post.note = 'This video will be removed after 30 minutes.';
		}

		posts.push(post);
		writePosts(posts);

		// return the post including the delete token so the client can store it locally
		return res.json({ ok: true, post });
	}catch(e){ console.error('Post save failed', e); return res.status(500).json({ ok:false, error:'Post failed' }); }
});

// Reply to a post (thread). Supports optional image/video attachments.
app.post('/api/reply', upload.fields([{ name: 'image', maxCount: 1 }, { name: 'video', maxCount: 1 }]), (req, res) => {
	try{
		const postId = req.body && req.body.postId;
		const comment = req.body && req.body.comment ? String(req.body.comment).slice(0,2000) : '';
		if (!postId) return res.status(400).json({ ok:false, error: 'postId required' });
		const posts = readPosts();
		const idx = posts.findIndex(p => String(p.id) === String(postId));
		if (idx === -1) return res.status(404).json({ ok:false, error: 'Post not found' });

		// handle files
		let image = null; let video = null;
	if (req.files && req.files.image && req.files.image[0]) image = `/media/${req.files.image[0].filename}`;
		if (req.files && req.files.video && req.files.video[0]){
			const vf = req.files.video[0];
			if (!vf.mimetype || !vf.mimetype.startsWith('video/')){
				try{ fs.unlinkSync(path.join(UPLOADS_DIR, vf.filename)); }catch(e){}
				return res.status(400).json({ ok:false, error: 'Uploaded file is not a video' });
			}
			video = `/media/${vf.filename}`;
			try{ const full = path.join(UPLOADS_DIR, vf.filename); const st = fs.statSync(full); console.log('Uploaded reply video saved:', full, 'size=', st.size, 'mimetype=', vf.mimetype); }catch(e){ console.warn('Uploaded reply video file not found after save', vf.filename, e); }
		}

		const reply = {
			id: Date.now() + '-' + Math.random().toString(36).slice(2,8),
			name: 'Anonymous',
			comment,
			image,
			video,
			ts: Date.now()
		};
		if (video) reply.expires = Date.now() + (30 * 60 * 1000);

		if (!Array.isArray(posts[idx].replies)) posts[idx].replies = [];
		posts[idx].replies.push(reply);
		writePosts(posts);

		return res.json({ ok:true, reply, post: posts[idx] });
	}catch(e){ console.error('Reply save failed', e); return res.status(500).json({ ok:false, error:'Reply failed' }); }
});

// Direct Messages: send and fetch
app.post('/api/dm', upload.single('attachment'), (req, res) => {
	try{
		const from = req.body.from ? String(req.body.from).trim().slice(0,80) : '';
		const to = req.body.to ? String(req.body.to).trim().slice(0,80) : '';
		const message = req.body.message ? String(req.body.message).slice(0,2000) : '';
		if (!from || !to || !message) return res.status(400).json({ ok:false, error:'from, to and message are required' });
		let attachment = null;
	if (req.file) attachment = `/media/${req.file.filename}`;
		const dms = readDms();
		const dm = { id: Date.now() + '-' + Math.random().toString(36).slice(2,9), from, to, message, attachment, ts: Date.now(), read: false };
		dms.push(dm);
		writeDms(dms);
		return res.json({ ok:true, dm });
	}catch(e){ console.error('DM save failed', e); return res.status(500).json({ ok:false, error:'Save failed' }); }
});

// Fetch DMs for a username (inbox and sent). Provide ?user=<username>
app.get('/api/dm', (req, res) => {
	try{
		const user = req.query.user ? String(req.query.user).trim() : '';
		if (!user) return res.status(400).json({ ok:false, error:'user query required' });
		const dms = readDms();
		const list = dms.filter(m => m.to === user || m.from === user).sort((a,b)=> (b.ts||0)-(a.ts||0));
		return res.json(list);
	}catch(e){ console.error('DM read failed', e); return res.status(500).json({ ok:false, error:'Read failed' }); }
});

// Save profile (with optional avatar). Returns an id for the saved profile.
app.post('/api/profile', upload.single('avatar'), (req, res) => {
	try {
		const mode = req.body.mode || 'markdown';
		const content = typeof req.body.content === 'string' ? req.body.content : '';
		let avatar = null;
		if (req.file) avatar = `/uploads/${req.file.filename}`;

		const id = Date.now() + '-' + Math.random().toString(36).slice(2,9);
		const profile = { id, mode: String(mode).slice(0,40), content: String(content).slice(0,20000), avatar, ts: Date.now() };
		const file = path.join(PROFILES_DIR, id + '.json');
		fs.writeFileSync(file, JSON.stringify(profile, null, 2), 'utf8');
		return res.json({ ok: true, id, profile });
	} catch (e) {
		console.error('Save profile failed', e);
		return res.status(500).json({ ok: false, error: 'Save failed' });
	}
});

// Get profile by id
app.get('/api/profile/:id', (req, res) => {
	try {
		const id = String(req.params.id || '').replace(/[^a-zA-Z0-9\-_.]/g, '');
		const file = path.join(PROFILES_DIR, id + '.json');
		if (!fs.existsSync(file)) return res.status(404).json({ ok: false, error: 'Not found' });
		const profile = JSON.parse(fs.readFileSync(file, 'utf8'));
		return res.json({ ok: true, profile });
	} catch (e) {
		console.error('Read profile failed', e);
		return res.status(500).json({ ok: false, error: 'Read failed' });
	}
});

// Error handler middleware
app.use((err, req, res, next) => {
	console.error('Server error:', err && err.stack ? err.stack : err);
	if (err && err.code === 'LIMIT_FILE_SIZE') {
		return res.status(413).json({ ok: false, error: 'File too large (limit 20MB)' });
	}
	const message = err && err.message ? err.message : 'Internal server error';
	res.status(500).json({ ok: false, error: message });
});

app.listen(PORT, () => {
	console.log(`Imageboard server running on http://localhost:${PORT}`);
});

