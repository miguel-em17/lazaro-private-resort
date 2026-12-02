# Vendored browser libraries

These files are served locally so the identity wizard works without a CDN.

| Library | Version | Source | License |
|---|---|---|---|
| Tesseract.js | 7.0.0 | https://github.com/naptha/tesseract.js | Apache-2.0 |
| Tesseract.js Core | 7.0.0 | https://github.com/naptha/tesseract.js-core | Apache-2.0 |
| eng.traineddata | 4.0.0 best_int | https://tessdata.projectnaptha.com | Apache-2.0 |
| vladmandic/face-api | master snapshot | https://github.com/vladmandic/face-api | MIT |

`face-api.js` bundles TensorFlow.js. Models used: `tiny_face_detector`,
`face_landmark_68`, and `face_recognition`.

ID and selfie image processing runs in the guest's browser. Recognized OCR text
is sent transiently for server-side parsing and is not stored. Extracted fields
and numeric face descriptors are retained; raw ID/selfie images are never
uploaded or stored.
