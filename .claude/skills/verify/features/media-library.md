---
paths:
  - 'src/server/library/**'
  - 'src/server/carousel/library-photos.ts'
  - 'src/lib/uploads.ts'
  - 'src/routes/api/uploads/**'
  - 'src/routes/api/brands/**'
  - '!src/routes/api/brands/$brandId.publish-posts.ts'
  - 'src/components/carousel-editor/uploads.tsx'
  - 'src/components/uploads.tsx'
  - 'src/components/uploads-library.tsx'
  - 'src/components/uploads-detail.tsx'
  - 'src/components/size-picker.tsx'
  - 'src/components/file-viewer.tsx'
  - 'src/routes/_app/uploads.tsx'
  - 'src/server/brand-functions.ts'
  - 'scripts/verify-mcp-uploads.ts'
  - 'scripts/verify-uploads.ts'
  - 'scripts/verify-photo-layers.ts'
run:
  - npm run verify:flow -- --features media-library
  - 'manual: npm run verify:mcp-uploads: delete_uploads needs Vectorize, which is remote-only, so it needs a Wrangler login and a .dev.vars with a localhost BETTER_AUTH_URL'
  - 'manual: search and Delete on /uploads and in the editor panel: both call Vectorize, which runs only remotely'
---

# Media library (Uploads)

Uploads: upload, naming, rename, copy name and ID, download, the tray, and uploads on slides.

Proof: Glendy names camera-named uploads through the fake AI, rename and Download work, Copy name and Copy ID reach the clipboard from the page and the editor panel, and the tray makes a carousel of full-bleed slides. Search and Delete need Vectorize, which runs only remotely. Videos and other files come from slide comments, so `verify:slide-comments` proves those.

Details: [docs/verify/media-library.md](../../../../docs/verify/media-library.md)
