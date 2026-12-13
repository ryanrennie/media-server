const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(cors());

const IMAGE_DIR = path.join(__dirname, 'images');
const VALID_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

// Map: id -> array of relative file paths (e.g., "1234.12" -> ["John - 1234.12/photo1.jpg", ...])
const imageIndex = new Map();

// Extracts "1234.12", "222.10", or "01.23" from folder names like "John - 1234.12" or filenames
function extractId(relativePath) {
  const normalized = relativePath.split(path.sep).join('/');
  const segments = normalized.split('/');

  for (let i = 0; i < segments.length; i++) {
    const isFile = i === segments.length - 1;
    // Strip file extension only on the final segment so ".12" in "1234.12" isn't treated as an extension
    const target = isFile ? path.parse(segments[i]).name : segments[i];

    // Matches digits.digits (e.g., 1234.12, 222.10, 01.23) bounded by non-digits or start/end
    const match = target.match(/(?:^|[^\d.])(\d+\.\d+)(?:$|[^\d.])/);
    if (match) return match[1];
  }
  return null;
}

function addToIndex(relativePath) {
  const ext = path.extname(relativePath).toLowerCase();
  if (!VALID_EXTS.has(ext)) return;

  const id = extractId(relativePath);
  if (!id) return;

  const normalized = relativePath.split(path.sep).join('/');
  if (!imageIndex.has(id)) {
    imageIndex.set(id, []);
  }

  const list = imageIndex.get(id);
  if (!list.includes(normalized)) {
    list.push(normalized);
    list.sort((a, b) => a.length - b.length || a.localeCompare(b));
  }
}

function removeFromIndex(relativePath) {
  const id = extractId(relativePath);
  if (!id || !imageIndex.has(id)) return;

  const normalized = relativePath.split(path.sep).join('/');
  const updated = imageIndex.get(id).filter((item) => item !== normalized);

  if (updated.length === 0) {
    imageIndex.delete(id);
  } else {
    imageIndex.set(id, updated);
  }
}

function buildIndex() {
  imageIndex.clear();
  const entries = fs.readdirSync(IMAGE_DIR, { recursive: true });
  for (const entry of entries) {
    addToIndex(entry);
  }
  console.log(`Indexed ${imageIndex.size} people/IDs in memory.`);
}

buildIndex();

// Live watcher: keeps index accurate when files are added, renamed, or removed
fs.watch(IMAGE_DIR, { recursive: true }, (eventType, filename) => {
  if (!filename) return;
  const fullPath = path.join(IMAGE_DIR, filename);

  if (fs.existsSync(fullPath)) {
    addToIndex(filename);
  } else {
    removeFromIndex(filename);
  }
});

// Serve static image files with caching
app.use('/files', express.static(IMAGE_DIR, { maxAge: '1d', immutable: true }));

// API endpoint: GET /api/images/1234.12
app.get('/api/images/:id', (req, res) => {
  const files = imageIndex.get(req.params.id);

  if (!files || files.length === 0) {
    return res.status(404).json({ id: req.params.id, count: 0, images: [] });
  }

  const baseUrl = `${req.protocol}://${req.get('host')}/files`;
  const urls = files.map((file) => `${baseUrl}/${encodeURI(file)}`);

  res.json({
    id: req.params.id,
    count: urls.length,
    images: urls,
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Visitor ID card photos (IMS Visits), by the visitor's ID number: the same idea as inmate photos by inmate ID.
//   folder: VISITOR_ID_DIR, or visitor-ids next to this file (kept apart from the inmate photos).
//           New photos: <folder>/<ID NUMBER>/front_<time>.jpg (or back_...). Photos from the old system, named
//           like "Jane-Doe-National ID-19910419031-front.jpg", are found by the number in their name once copied
//           anywhere into the folder.
//   GET  /api/visitor-ids/<id number>             -> { id, count, images: [url, ...] }   (front photos first)
//   POST /api/visitor-ids/<id number>/<front|back> body: the image (Content-Type image/jpeg or image/png, max 10 MB)
//                                                 -> 201 { id, count, images }
//   GET  /visitor-files/<file>                    the image itself
// ID numbers are matched without spaces and in capitals: "ab 123" and "AB123" are the same visitor.
// ---------------------------------------------------------------------------------------------------------------
const ID_DIR = path.resolve(process.env.VISITOR_ID_DIR || path.join(__dirname, 'visitor-ids'));
const ID_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png' };
const ID_NUMBER = /^[A-Z0-9][A-Z0-9-]{0,29}$/;
const LEGACY_NAME = /-([A-Za-z0-9]+)-(front|back)$/i;
const visitorIndex = new Map(); // ID number -> [relative file paths]

/** "ab 123" -> "AB123"; null when it cannot be an ID number. */
function idNumberOf(raw) {
  const n = String(raw || '').replace(/\s+/g, '').toUpperCase();
  return ID_NUMBER.test(n) ? n : null;
}

/** The ID number a stored file belongs to: its folder (new photos) or the number in an old-system file name. */
function visitorIdOf(relativePath) {
  const segments = relativePath.split(path.sep).join('/').split('/');
  if (segments.length > 1) {
    const folder = idNumberOf(segments[0]);
    if (folder) return folder;
  }
  const m = LEGACY_NAME.exec(path.parse(segments[segments.length - 1]).name);
  return m ? idNumberOf(m[1]) : null;
}

// front photos first, then back; the newest first within each (new photos carry their time; old-system ones are oldest)
function sortVisitorFiles(list) {
  const side = (f) => (/front/i.test(path.basename(f)) ? 0 : /back/i.test(path.basename(f)) ? 1 : 2);
  const time = (f) => Number((/_(\d{10,})\.\w+$/.exec(f) || [])[1] || 0);
  list.sort((a, b) => side(a) - side(b) || time(b) - time(a) || a.localeCompare(b));
}

function addVisitorFile(relativePath) {
  if (!VALID_EXTS.has(path.extname(relativePath).toLowerCase())) return;
  const id = visitorIdOf(relativePath);
  if (!id) return;
  const normalized = relativePath.split(path.sep).join('/');
  const list = visitorIndex.get(id) || [];
  if (!list.includes(normalized)) list.push(normalized);
  sortVisitorFiles(list);
  visitorIndex.set(id, list);
}

function removeVisitorFile(relativePath) {
  const id = visitorIdOf(relativePath);
  if (!id || !visitorIndex.has(id)) return;
  const normalized = relativePath.split(path.sep).join('/');
  const left = visitorIndex.get(id).filter((f) => f !== normalized);
  if (left.length) visitorIndex.set(id, left);
  else visitorIndex.delete(id);
}

fs.mkdirSync(ID_DIR, { recursive: true });
for (const entry of fs.readdirSync(ID_DIR, { recursive: true })) addVisitorFile(entry);
console.log(`Indexed visitor ID photos for ${visitorIndex.size} ID numbers.`);
fs.watch(ID_DIR, { recursive: true }, (eventType, filename) => {
  if (!filename) return;
  if (fs.existsSync(path.join(ID_DIR, filename))) addVisitorFile(filename);
  else removeVisitorFile(filename);
});

app.use('/visitor-files', express.static(ID_DIR, { maxAge: '1d', immutable: true }));

function visitorImages(req, id) {
  const base = `${req.protocol}://${req.get('host')}/visitor-files`;
  const images = (visitorIndex.get(id) || []).map((f) => `${base}/${encodeURI(f)}`);
  return { id, count: images.length, images };
}

app.get('/api/visitor-ids/:idNumber', (req, res) => {
  const id = idNumberOf(req.params.idNumber);
  if (!id) return res.status(400).json({ error: 'Not an ID number.' });
  const found = visitorImages(req, id);
  res.status(found.count ? 200 : 404).json(found);
});

// the first bytes must match the type, so a renamed file is refused
function looksLike(type, buf) {
  if (type === 'image/jpeg') return buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (type === 'image/png') return buf.length > 8 && buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG';
  return false;
}

app.post('/api/visitor-ids/:idNumber/:side', express.raw({ type: Object.keys(ID_TYPES), limit: '10mb' }), (req, res) => {
  const id = idNumberOf(req.params.idNumber);
  const side = String(req.params.side).toLowerCase();
  if (!id) return res.status(400).json({ error: 'Not an ID number.' });
  if (side !== 'front' && side !== 'back') return res.status(400).json({ error: 'The side must be front or back.' });
  const type = String(req.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (!ID_TYPES[type] || !Buffer.isBuffer(req.body) || !looksLike(type, req.body)) {
    return res.status(400).json({ error: 'Send a JPG or PNG image.' });
  }
  const relative = path.join(id, `${side}_${Date.now()}${ID_TYPES[type]}`);
  try {
    fs.mkdirSync(path.join(ID_DIR, id), { recursive: true });
    fs.writeFileSync(path.join(ID_DIR, relative), req.body, { flag: 'wx' });
  } catch (err) {
    console.error('Could not save a visitor ID photo:', err.message);
    return res.status(500).json({ error: 'Could not save the photo on the media server.' });
  }
  addVisitorFile(relative); // at once, without waiting for the folder watcher
  res.status(201).json(visitorImages(req, id));
});

// a bigger upload than allowed: answer in JSON
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'The photo is larger than 10 MB.' });
  next(err);
});

app.listen(4000, () => console.log(`Media server running at http://localhost:4000 (visitor ID photos: ${ID_DIR})`));
