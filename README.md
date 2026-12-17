# FitMirror: Virtual Fitting Room with Gemini

- **AI Mirror Video (`server/vtonDiffusionService.js`)**: Animates any fitted portrait into a realistic 3.5s moving mirror-turn MP4 video using **Wan 2.2 14B Video Diffusion** (`Upsampler/wan-2-2-14b-image-to-video` / `AST-1320/Wan-2.2-14B-Image-to-Video-Lightning`) via `/api/animate-fit` using your free `HF_TOKEN`.
- **High-Res Neural Studio Fit (`server/geminiService.js`, `server/vtonDiffusionService.js`)**: Pairs Google Gemini multimodal analysis with GPU virtual try-on diffusion (`Leffa VITON-HD` / `IDM-VTON`) and MediaPipe HD face/hair restoration (`public/mediapipe/`) when you click **Capture Neural Fit**.

## Project Structure

```text
gemini-virtual-tryon/
├── DESIGN.md                    # Editorial atelier design direction and written decisions
├── .env.example                 # Environment template (GEMINI_API_KEY, HF_TOKEN, PORT)
├── package.json                 # Project dependencies and scripts
├── vite.config.js               # Vite + Tailwind CSS v4 + integrated Express API middleware
├── public/garments/             # Studio garment product photographs and sample model portrait
├── server/
│   ├── app.js                   # Express routes: /api/try-on, /api/fetch-image, /api/health
│   ├── index.js                 # Standalone Express entry point (127.0.0.1:8787)
│   ├── geminiService.js         # Gemini multimodal analysis + paid-tier image synthesis
│   └── vtonDiffusionService.js  # Neural diffusion virtual try-on client (IDM-VTON / Leffa)
└── src/
    ├── App.jsx                  # Asymmetric 7/5 atelier layout and state management
    ├── index.css                # Daylight and Evening studio CSS custom properties
    ├── data/sampleClothes.js    # Studio Rack reference garments
    ├── utils/imageUtils.js      # Canvas normalization and clipboard HTML/URL extraction
    └── components/
        ├── Header.jsx           # Wordmark, section nav, engine select, theme toggle, API modal
        ├── FittingStage.jsx     # Dual-pane live mirror, portrait upload, and fitted result
        ├── ClothingDropzone.jsx # Global Cmd/Ctrl+V paste, URL loader, cut selector, Studio Rack
        └── LookbookHistory.jsx  # Contact-sheet session history for comparing fitted looks
```

## Setup and Run

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure credentials:
   - Copy `.env.example` to `.env` and set `GEMINI_API_KEY` (from Google AI Studio) and optional `HF_TOKEN` (free Read token from Hugging Face for higher daily GPU quota), or enter them in the **Configure API Keys** dialog inside the app.
3. Launch the development server:
   ```bash
   npm run dev
   ```
4. Open `http://localhost:5173`.

## Production Deployment

### Option A: Render.com (Free Web Service)
1. Push this repository to GitHub (includes `render.yaml`).
2. Create a **New Web Service** on Render connected to the repository (Build: `npm install && npm run build`, Start: `npm start`).
3. Set `GEMINI_API_KEY`, `HF_TOKEN`, and optional `DECART_API_KEY` in Environment Variables.

### Option B: Google Cloud Run
```bash
gcloud run deploy fitmirror-virtual-tryon --source . --min-instances=0 --allow-unauthenticated
```
Then set `GEMINI_API_KEY` and `HF_TOKEN` in Cloud Run service environment variables.
