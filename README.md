# Local Media Server

A lightweight, high-speed Node.js & Express media server that serves local or network-mounted images directly from the filesystem using an in-memory `Map` index for O(1) lookups across 100,000+ files and thousands of person folders.

---

## Features
- **Instant Multi-Image Lookups (O(1)):** Indexes all image file paths by person ID into memory (~25–40 MB RAM for 100,000 files) for sub-millisecond lookups.
- **Person Folder Grouping:** Automatically groups all images inside a person's folder (e.g., `John - 1234.12/`) under their `digits.digits` ID (`1234.12`, `222.10`, `01.23`).
- **Non-Blocking Async Scanner (100k+ Scale):** Walks directories asynchronously without blocking incoming requests and performs atomic in-memory swaps when re-indexing.
- **Remote Network Share Support:** Works with local drives as well as mounted SMB/CIFS shares, Windows UNC paths, and NFS mounts.
- **Browser Caching & CORS Ready:** Serves static image files with `Cache-Control` headers, URL-encoded paths, and CORS enabled for React integration.

---

## Prerequisites
- **Node.js** v20.0.0 or higher ([Download Node.js](https://nodejs.org))

---

## Project Structure

```text
local-media-server/
├── images/                  # Default root directory for person folders (or point to an external/network path)
│   ├── John - 1234.12/
│   │   ├── photo1.jpg
│   │   └── front.png
│   └── Jane Doe - 01.23/
│       └── profile.jpg
├── node_modules/            # Installed dependencies
├── package.json             # Project metadata and dependencies
├── server.js                # Express server, ID extractor, and async in-memory file indexer
└── README.md                # Project documentation
```

---

## Installation & Setup

1. **Navigate to the project directory:**
   ```bash
   cd local-media-server
   ```

2. **Install dependencies:**
   ```bash
   npm install express cors
   ```

3. **Configure the image directory (Local or Remote):**
   Open `server.js` and set `IMAGE_DIR` to your local folder or mounted network share:
   ```javascript
   // Option A: Default local folder inside this project
   const IMAGE_DIR = path.join(__dirname, 'images');

   // Option B: Local custom path (Windows / macOS / Linux)
   // const IMAGE_DIR = 'D:\\Media\\people-folders';
   // const IMAGE_DIR = '/Users/yourname/Pictures/people-folders';

   // Option C: Remote network share (Windows UNC path or mapped drive)
   // const IMAGE_DIR = '\\\\192.168.1.50\\shared\\people-folders';
   // const IMAGE_DIR = 'Z:\\people-folders';

   // Option D: Remote network share (macOS / Linux SMB or NFS mount)
   // const IMAGE_DIR = '/mnt/nas/people-folders';
   ```

4. **Start the server:**
   ```bash
   node server.js
   ```
   The server starts immediately and indexes files in the background:
   ```text
   Media server running at http://localhost:4000
   Indexed 24500 IDs in 1840ms
   ```

---

## How Folder & File Matching Works

The server scans all `.jpg`, `.jpeg`, `.png`, `.webp`, and `.gif` files inside `IMAGE_DIR` and extracts the `digits.digits` ID from the person folder name (or filename), preserving leading and trailing zeros:

| Path on Disk | Extracted ID | Notes |
| :--- | :--- | :--- |
| `John - 1234.12/photo1.jpg` | `1234.12` | Matches ID from folder name |
| `John - 1234.12/sub/front.png` | `1234.12` | Grouped into the same `1234.12` list |
| `Alex - 222.10/id.webp` | `222.10` | Preserves trailing zero |
| `Jane Doe - 01.23/pic.jpg` | `01.23` | Preserves leading zero |

---

## API Reference

### 1. Get All Images by Person ID
Returns a JSON object containing the count and direct URLs of all images matching the requested ID.

- **Endpoint:** `GET /api/images/:id`
- **URL Parameters:**
  - `id` *(required)* — The `digits.digits` ID number (e.g., `1234.12` or `01.23`).

#### Example Request
```http
GET http://localhost:4000/api/images/1234.12
```

#### Responses

* **`200 OK`**
  ```json
  {
    "id": "1234.12",
    "count": 2,
    "images": [
      "http://localhost:4000/files/John%20-%201234.12/photo1.jpg",
      "http://localhost:4000/files/John%20-%201234.12/front.png"
    ]
  }
  ```

* **`404 Not Found`**
  ```json
  {
    "id": "1234.12",
    "count": 0,
    "images": []
  }
  ```

---

### 2. Trigger Background Re-Index
Rescans `IMAGE_DIR` in the background and atomically swaps the updated index into memory with zero downtime. Use this after adding, renaming, or deleting files on disk or on a network share.

- **Endpoint:** `POST /api/reindex`

#### Example Request
```bash
curl -X POST http://localhost:4000/api/reindex
```

#### Response (`200 OK`)
```json
{
  "status": "Re-indexing started in background"
}
```

---

### 3. Serve Static Image File
Streams the raw binary image directly from disk with 1-day browser caching (`Cache-Control: public, max-age=86400, immutable`).

- **Endpoint:** `GET /files/*`
- **Example:** `GET http://localhost:4000/files/John%20-%201234.12/photo1.jpg`

---

## Visitor ID Photos (IMS Visits)

The same server also keeps photos of visitors' ID cards, **by the visitor's ID number**, the same way inmate photos
are kept by inmate ID. IMS (Visits) saves and shows them straight from the browser.

- **Folder:** `visitor-ids/` next to `server.js`, or the folder in the `VISITOR_ID_DIR` environment variable (for
  example a network share). Kept apart from `images/`.
- **New photos:** `visitor-ids/<ID NUMBER>/front_<time>.jpg` and `back_<time>.jpg`. Retaking a photo adds a newer
  file; the newest is shown.
- **Photos from the old system** (named like `Jane-Doe-National ID-19910419031-front.jpg`): copy them anywhere into
  the folder; they are found by the number in their name.
- **ID numbers** are matched without spaces and in capitals (`ab 123` = `AB123`): letters, digits and dashes, up to
  30 characters.

| Request | What it does |
|---|---|
| `GET /api/visitor-ids/<id number>` | `{ "id", "count", "images": [url, ...] }`, front photos first, newest first; 404 with `count: 0` when there are none |
| `POST /api/visitor-ids/<id number>/front` (or `/back`) | Saves the request body (`Content-Type: image/jpeg` or `image/png`, at most 10 MB) and answers `201` with the same list |
| `GET /visitor-files/<path>` | The image file |

In IMS, add the server under Settings > Roles & Permissions > **Visitor ID servers** (it can be the
same address as the inmate photo server). Like the inmate photos, these requests need no password: keep the server
on the internal network.

After updating `server.js`, restart it: `pm2 restart local-media-server`.

---

## React Integration Example

Fetch the list of URLs from `/api/images/:id` and render each image:

```jsx
import { useEffect, useState } from 'react';

export function PersonImages({ personId }) {
  const [images, setImages] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetch(`http://localhost:4000/api/images/${personId}`)
      .then((res) => res.json())
      .then((data) => {
        setImages(data.images || []);
        setLoading(false);
      })
      .catch(() => {
        setImages([]);
        setLoading(false);
      });
  }, [personId]);

  if (loading) return <p>Loading images...</p>;
  if (images.length === 0) return <p>No images found for {personId}</p>;

  return (
    <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
      {images.map((url) => (
        <img
          key={url}
          src={url}
          alt={`Person ${personId}`}
          loading="lazy"
          style={{ width: 200, height: 200, objectFit: 'cover', borderRadius: 8 }}
        />
      ))}
    </div>
  );
}
```

---

## Scaling & Remote Storage Guidelines (100,000+ Files)

- **Why `fs.watch` is Disabled at Scale:** Continuous OS file watching across 100,000+ files or network shares causes high CPU usage, Linux `ENOSPC` watcher limits, or hung connections on SMB/NFS drives. Instead, trigger `POST /api/reindex` on a schedule (e.g., cron job) or after batch file uploads.
- **Scanning Remote Shares:** Pointing `IMAGE_DIR` to a mounted SMB/NFS share or UNC path (`\\server\share`) works out of the box, though initial scans take longer (30 seconds to a few minutes for 100k files) due to network round-trip latency.
- **Best Performance Option for Remote Machines:** If the remote host is a PC, server, or NAS capable of running Node.js, run `server.js` directly on that machine and point your React app to its LAN IP (e.g., `http://192.168.1.50:4000`) to eliminate network filesystem scanning overhead.
- **Avoid Huge Flat Directories:** Keeping person folders grouped (e.g., `John - 1234.12/`) or sharded by prefix keeps OS directory lookups fast.

---

## Running in the Background (Optional)

To keep the media server running continuously in the background after closing your terminal, use **PM2**:

```bash
# Install PM2 globally
npm install -g pm2

# Start the server as a background process
pm2 start server.js --name local-media-server

# View logs
pm2 logs local-media-server

# Restart or stop the server
pm2 restart local-media-server
pm2 stop local-media-server
```
