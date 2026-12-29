# SLEEP GUARD AI
*Stay Awake. Stay Aware. Stay Safe.*

Browser-based drowsiness monitor using MediaPipe Face Landmarker, Chart.js and plain HTML/CSS/JS.
**Experimental visual tool. Not a medical or safety device.**

## Installation and VS Code setup
No build step or npm install. You need Chrome or Edge, a webcam and internet (libraries and model load from CDNs).
1. Install [VS Code](https://code.visualstudio.com).
2. Unzip, then **File → Open Folder → sleep-detector**.
3. Open Extensions (Ctrl+Shift+X) and install **Live Server**.

## Run locally
Right-click `index.html` → **Open with Live Server**. Or run `python -m http.server 8000` in the folder and open http://localhost:8000.
Unzip first. A local server is the most reliable way to get camera access.

## How it works
- EAR = (two eyelid gaps) / (2 × eye width), averaged over both eyes.
- The first 3 s calibrate your threshold (72% of your open-eye EAR) and head position.
- Closed under 0.5 s: blink, ignored. 0.5 s or more: Drowsy. 2.5 s or more: Sleeping.
- A dropped head shortens the sleeping limit by 30%.
- Sleepiness % is a rule-based score from closure time, share of the last 60 s closed, yawns and head drop. It is not a probability.

## Test it
| Do this | Expect |
|---|---|
| Look at the screen | Awake |
| Blink normally | Stays Awake |
| Close eyes about 1 s | Drowsy |
| Close eyes 3 s | Sleeping, alarm, warning, event count +1 |
| Yawn widely for 2 s | Yawn count +1 |
| Lower your chin | Head: Dropping |
| Leave the frame | Face not detected |
| Two people in view | Closest face tracked |

Also try Test alarm, each sound, notifications, theme, fullscreen and CSV download (current or last session since page load).

## Troubleshooting
- **Camera blocked:** allow it from the address bar, and check OS camera privacy settings.
- **Camera busy:** close Zoom, Teams or other camera apps.
- **Model will not load:** check internet, firewall or ad blocker; see the F12 console.
- **Eyes read wrong:** press Recalibrate with eyes open, or adjust the EAR slider. Reduce glare on glasses and add front light.
- **No sound:** check volume; press Test alarm.
- **No notification:** allow them in browser and OS settings. Some mobile browsers do not support them.
- **Slow in background tab:** browsers throttle hidden tabs, so keep this tab visible.

## Deploy free
**GitHub Pages:** create a public repository, upload the contents of `sleep-detector` (with `index.html` at the root), then **Settings → Pages → Deploy from a branch → main → / (root) → Save**.

**Vercel:** import the same repository at vercel.com, choose preset **Other**, leave build settings empty and Deploy.

## Privacy
Frames are analysed in your browser and never uploaded. Only settings and session summaries are kept in LocalStorage.
