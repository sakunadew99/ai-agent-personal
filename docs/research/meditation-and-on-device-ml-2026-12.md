# Meditation timer and on-device models (eye checks and more)

Research for Sakuna, 2026-12-12. Question: can the meditation timer be made more advanced, and can models such
as ML Kit or Hugging Face add eye checks and similar features?

## What Sakuna has today

- **No dedicated meditation timer.** Meditation exists as:
  - the guided routine "Breathing (4-7-8)" (`services/guided.py`), played by Guided play;
  - the 45-second breathing circle in Self-control SOS;
  - the physiological sigh in Quick wins;
  - YouTube meditation videos in Mindset.
- **The models are already in the APK.** The alarm module bundles these Google ML Kit models, all running on the
  phone:
  - face detection, including the eyes-open check used by the morning selfie proof;
  - pose detection (squats and push-ups);
  - image labelling;
  - barcode scanning.
- **The camera library (CameraX 1.4.2) is already in the APK too.**
- **The offline sound service plays in the background.** It runs as a foreground service, generates noise in code,
  and keeps playing with the screen off. It can also generate meditation bells, with no audio files needed.
- **Heart rate already comes in** from the Mi Band through Health Connect.

## Short answer

1. **Use ML Kit for anything that uses the camera.** It runs on the phone, works offline and is free. The face
   detector Sakuna already ships gives a per-eye "open" probability, head angles and eye positions. Those cover
   eyes-closed tracking, blink rate, nodding off and screen distance, with no new library.
2. **Don't use Hugging Face for camera features.**
   - Camera frames must never leave the phone, so a server model is the wrong tool for this.
   - Hugging Face stays what it is today: small server-side text jobs, such as the Sinhala translation fallback.
     OpenAI stays the main AI.
   - It's also a source of on-device model files. For example, the YAMNet sound model used by MediaPipe is
     published on Hugging Face.
3. **The meditation timer itself needs no AI.** Bells, presets, breath pacing, breath counting, before/after mood and
   streaks are plain code. That's also the most useful part.

## Part 1: an advanced meditation timer (plain code)

| Feature | What it does | Evidence / why |
|---|---|---|
| Presets 5 / 10 / 13 / 20 min + custom | Quick start | — |
| "13 minutes for 8 weeks" program | Daily target with progress | In a small trial (about 42 beginners), 13 min/day of guided meditation improved mood, attention and memory at 8 weeks, but not at 4 (Basso et al., 2019). Shows why sticking with it matters |
| Warm-up countdown + start, interval and end bells | Eyes-closed practice without looking at the phone | Bells are generated in the existing sound service, so they ring with the screen off |
| Haptic-only cues | Silent rooms, buses | — |
| Background sound | Rain, brown noise and others from offline sounds | Already built |
| Breath pacer | 6 breaths/min ("resonance"), box 4-4-4-4, 4-7-8, physiological sigh | Breathing about 6 times a minute is the core of HRV biofeedback. A meta-analysis found a large drop in self-reported stress and anxiety (g = 0.83; Goessl et al., 2017), but most studies were small |
| Breath counting | Tap on breaths 1–8, long-press on 9. Sakuna counts self-caught resets and miscounts | Proposed as an objective mindfulness measure (Levinson et al., 2014), with a partial replication (Wong et al., 2018). A 2023 study found resets track awareness but miscounts don't, so show it as practice feedback, not a score |
| Body scan / loving-kindness | Text steps with a soft cue per step | — |
| Before / after check | Mood and stress 1–5, plus Mi Band heart rate for the session window | Your own trend over weeks ("calmer by X on average"), worked out in plain code |
| Logging | Minutes to Reflection & spirit (Life compass), streak, day tracker "rest" | Compass already counts meditation |

## Part 2: eye checks with ML Kit (on the phone)

ML Kit face detection limits, from its documentation:

- The eyes-open value is a 0–1 probability.
- It only works for near-frontal faces, with the head turned less than about ±18°.
- Images should be at least 480×360, with the face around 100×100 px or larger.
- For live use: FAST mode, low resolution, and throttled calls.

| Check | How | Limits |
|---|---|---|
| **Eyes-closed tracker** (meditation, optional) | Phone propped up facing you. A few frames per second; reports "eyes closed 92% of the session" and an optional soft chime if your eyes stay open for long | Needs some light: in a dark room the camera sees nothing. Front camera on for the whole session (battery) |
| **Nodding off** (meditation and focus) | Head pitch drops sharply and stays down, so a gentle cue | Simple angle rule; tune with real use |
| **Blink-rate eye check** (60 s, on demand) | Read or scroll normally while Sakuna counts blinks per minute, then shows tips if low | A blink lasts roughly 0.1–0.4 s, so it needs about 10+ frames a second to catch most blinks (estimate). Blinking drops during screen use, most in games and reels (e.g. 20.8 → 8.9 a minute in children gaming), though not every study agrees. Not a medical test |
| **Screen distance check** | Eye positions + the camera's focal length give distance; warns under 30 cm. One-time calibration at a measured 40 cm makes it personal, because the gap between your eyes never changes | Without calibration it's rough (eye spacing differs between people). Google's MediaPipe iris method reports about 4% mean error (<10%), but needs a new library; only worth it if the calibrated ML Kit estimate isn't good enough |
| **20-20-20 breaks** (no camera) | After 20 min of continuous phone use (Shield already knows screen time): a 20-second "look far away" timer | A 2022 Aston University trial (29 computer users) found reminders cut eye-strain and dry-eye symptoms in 2 weeks, but not the clinical signs. Modest evidence |

**Privacy rules for every camera check:**

- Frames are analysed in memory and dropped.
- Nothing is saved, uploaded or sent to any AI.
- Only the numbers are stored (blinks per minute, % eyes closed).
- The camera runs only while the check is on screen with a visible indicator. No background camera, ever.

## Part 3: heart and breath

| Option | Notes |
|---|---|
| Mi Band heart rate (Health Connect) | Already read. Before vs after the session, no new permission |
| HRV (RMSSD) from Health Connect | Health Connect has a heart-rate-variability record type (Android 14+). Needs a new permission and an APK. It's unknown whether the Mi Band app writes HRV to Health Connect; check on the phone first |
| Finger-on-camera pulse | Torch + rear camera, no ML. At rest it matched ECG closely in validation studies (e.g. r≈0.997, about 1 bpm error with Cardiio). Face-only (contactless) was worse. HRV from the camera is less reliable and depends on the phone model |

## Part 4: other models, worth it or not

| Model | Use | Verdict |
|---|---|---|
| YAMNet via MediaPipe Audio (on the phone, 521 sound classes, about 12 ms per run on a Pixel 6) | Sleep sounds: snoring, coughing, talking | **Later.** New library plus an all-night microphone service; needs careful battery and privacy work and E2E |
| MediaPipe Face Landmarker (478 points, 52 blendshapes incl. eye blinks) | More precise blinks and the iris distance | **Only if needed.** ML Kit already covers it roughly; adds several MB |
| ML Kit GenAI (Gemini Nano on the phone) | Offline summaries and rewriting | **Skip for now.** Only recent flagship phones (e.g. Pixel 9/10, Galaxy S25/S26) |
| ML Kit translation | Offline translation | Not needed: Sinhala support for translation isn't confirmed (ML Kit language *identification* does list Sinhala); Sakuna's server already translates |
| Hugging Face (server) | Small text jobs | Keep as is; never for camera, microphone or body data |

## Suggested build order

All phone parts need a new APK; the native parts also need the Android E2E run.

1. **Meditation timer (JS + backend + small native bell change):**
   - presets, programs, bells with the screen off, pacer, breath counting, before/after mood and heart rate;
   - sessions saved with streak and weekly minutes;
   - the database change is expand-only.
2. **Eye check screen (native, ML Kit already bundled):**
   - blink-rate check, calibrated screen distance check;
   - optional eyes-closed and nodding-off tracker inside the meditation timer.
3. **Heart and screen health:**
   - finger-pulse before/after;
   - HRV from Health Connect if the band provides it;
   - 20-20-20 breaks from screen time.
4. **Later:** sleep sounds with YAMNet.

## Sources

- ML Kit face detection (Android guide and concepts): https://developers.google.com/ml-kit/vision/face-detection/android ,
  https://developers.google.com/ml-kit/vision/face-detection/face-detection-concepts
- MediaPipe Face Landmarker: https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker/android
- MediaPipe Iris depth (Google Research): https://research.google/blog/mediapipe-iris-real-time-iris-tracking-depth-estimation/
- Basso et al. 2019, brief daily meditation: https://pubmed.ncbi.nlm.nih.gov/30153464/
- Goessl et al. 2017, HRV biofeedback meta-analysis: https://www.cambridge.org/core/journals/psychological-medicine/article/effect-of-heart-rate-variability-biofeedback-training-on-stress-and-anxiety-a-metaanalysis/A839E9C968E54774DF5C8FB186764EF0
- Lehrer et al. 2020, HRV biofeedback review: https://pubmed.ncbi.nlm.nih.gov/32385728/
- Levinson et al. 2014, breath counting: https://www.frontiersin.org/articles/10.3389/fpsyg.2014.01202/full ;
  Wong et al. 2018: https://link.springer.com/doi/10.1007/s12671-017-0880-1 ; 2023 follow-up: https://link.springer.com/10.1007/s12671-023-02201-9
- 20-20-20 trial (Talens-Estarelles et al. 2022): https://pubmed.ncbi.nlm.nih.gov/35963776/
- Blinking and screens: https://pmc.ncbi.nlm.nih.gov/articles/PMC9169596 , https://pubmed.ncbi.nlm.nih.gov/31573824/
- Smartphone camera heart rate: https://www.ncbi.nlm.nih.gov/pmc/articles/PMC5368348/ , https://pubmed.ncbi.nlm.nih.gov/26938673/ ,
  https://doi.org/10.3389/fdgth.2024.1326511
- Health Connect HRV record: https://developer.android.com/reference/kotlin/android/health/connect/datatypes/HeartRateVariabilityRmssdRecord
- MediaPipe audio classifier (YAMNet): https://developers.google.com/edge/mediapipe/solutions/audio/audio_classifier/android ,
  https://huggingface.co/litert-community/MediaPipe-AudioClassifier-YAMNet
- ML Kit GenAI: https://developers.google.com/ml-kit/genai
- ML Kit translation languages: https://developers.google.com/ml-kit/language/translation/translation-language-support ,
  language identification: https://developers.google.com/ml-kit/language/identification/langid-support
