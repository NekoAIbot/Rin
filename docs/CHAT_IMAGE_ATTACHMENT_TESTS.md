# Web chat image attachment

Home's gallery and camera buttons open a native file picker. After selection,
Chat previews the image (or shows its filename if the browser cannot display
that format), keeps the draft, and sends only on explicit Send. Camera capture
depends on the browser; gallery is available separately. JPEG, PNG, WebP, HEIC
and HEIF files up to 5 MB are accepted. Image bytes go to the authenticated
analysis endpoint on Send, not to chat history. History stores an image marker,
the optional question, and the analysis response.

After installing the repository's locked dependencies, run:

```sh
node tests/multimodal-offline.mjs
TEST_DIR=$(mktemp -d)
npm install --prefix "$TEST_DIR" --ignore-scripts --no-audit --no-fund jsdom@26.1.0
RIN_TEST_DOM_MODULE="$TEST_DIR/node_modules/jsdom" node tests/chat-image-attachment-offline.mjs
npx --no-install tsc -p tsconfig.app.json --noEmit
npm run build
```

The DOM check mounts the real Home, Chat, picker, composer, and conversation
hook. Browser picker, auth, storage, and provider inputs are simulated; no
image or question leaves the test. This does not verify the physical camera,
real provider availability, or production deployment.
