# Meditation timer and on-device models (eye checks and more)

Research for Sakuna, 2026-12-12. Question: can the meditation timer be made more advanced, and can models such
as ML Kit or Hugging Face add eye checks and similar features?

**Status (2026-12-12):** parts 1 to 3 are built (meditation timer, eye checks, finger pulse, HRV from Health Connect,
20-20-20 breaks). Part 4 (sleep sounds with YAMNet) is not built yet. See the roadmap doc, "Meditation timer and eye /
body checks".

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

## Reusable open-source code

**Licence rules for Sakuna:**
- **MIT and Apache-2.0:** code can be adapted. Keep the copyright notice in the file, and keep a NOTICE file if the project has one.
- **MPL-2.0:** copyleft applies per file. A copied file stays MPL in its own file, and the rest of the app is not affected.
- **GPL, AGPL and EUPL:** use them only to read how they work. Do not copy their code into Sakuna, because that would put the whole APK under their licence.
- **Licence unknown:** treat the code as all rights reserved. Read it for ideas only.
- **No new npm packages** (CI uses `npm ci`). React Native and Flutter projects are references only. Native code can use the
  ML Kit and CameraX dependencies already in `sakuna-alarm`, and Gradle dependencies can still be added there.

### Meditation timer and bells

| Project | Licence | What to take |
|---|---|---|
| Zazen (Andrea Tupini), F-Droid `com.zazen` | MIT | Interval bells, open-ended sits that count up, keeps counting after the closing bell, no internet permission. The closest match to our plan. |
| Zazen Meditation Timer (Georg Graf), F-Droid `at.priv.graf.zazentimer` | MIT | Sessions made of several sections (settle, sit, walk) with their own bells. A good model for presets. |
| Meditate (janekbt), F-Droid `io.github.janekbt.Meditate` | GPL-3.0+ | Reference only: fixed, periodic and random bells, guided mode. |
| Meditation (nyxkn), F-Droid `com.nyxkn.meditation` | GPL-3.0 | Reference only. |
| exner Meditation Timer, F-Droid `com.exner.tools.meditationtimer` | EUPL | Reference only. |
| Medito, `meditohq/medito-app` | AGPL-3.0 (code); content has its own terms | Reference only. Don't copy the code or the audio. |

**Plan:**
- Write the timer ourselves. The logic is small: a schedule of bell times plus a count-up mode.
- Bells go through `SoundService.kt`, generated by synthesis like the noise, so no audio files are needed.
- The two MIT apps are fine to read closely when choosing bell timing and session-section behaviour.

### Breath pacer

| Project | Licence | What to take |
|---|---|---|
| Breathly, `mmazzarolo/breathly-app` | MPL-2.0 | A React Native breathing app built with core `Animated`, with no extra packages. Useful for how it handles timing and the expand/hold/shrink animation. |

**Plan:** write our own pacer component with `Animated` (6 breaths a minute by default). If a Breathly file is ever copied, it stays a separate MPL file.

### Eye checks with ML Kit (blink rate, eyes closed, nodding off)

| Project | Licence | What to take |
|---|---|---|
| ML Kit samples, `googlesamples/mlkit` (`LivePreviewActivity`, `FaceDetectorProcessor`) | Apache-2.0 | The official CameraX → `ImageAnalysis` → `InputImage` → face detector pipeline, with the correct rotation and front-camera handling. |
| ML Kit codelab, `android/codelab-mlkit-android` | Apache-2.0 | A smaller, step-by-step version of the same pipeline. |
| DriveSafe, `BekhruzDev/DriveSafe` | Not checked | Reference only: ML Kit and CameraX drowsiness alarm in Kotlin. |
| Fritz.ai and GeeksforGeeks blink tutorials | Articles | Ideas only: an eyes-open probability below about 0.4 counts as closed. |

**Plan:**
- `ProofChallenges.kt` already uses face detection (eyes-open threshold 0.55), so an eye-check screen can reuse that setup.
- Count a blink only on an open → closed → open change that lasts 2 to 8 frames, not on one frame below the threshold.
- For drowsiness, use PERCLOS (the share of time the eyes are mostly closed over about 60 s) and long closures, not single blinks.
- Old `googlesamples/android-vision` is deprecated; don't use it.

### Screen distance

| Project | Licence | What to take |
|---|---|---|
| ivanludvig write-up, "Calculating screen to face distance" (Android) | Article | The method: distance = focal length × real eye spacing ÷ eye spacing in pixels. Focal length and sensor size come from `CameraCharacteristics`. |
| `szkxv6/Android-Screen-to-Face-Distance-Measurement` | Not checked | Reference only: eye-spacing method with a one-time calibration at a known distance. |
| `meghanasr47/facedistance` | Not checked | Reference only: the same idea with ML Kit. |
| MediaPipe samples, `google-ai-edge/mediapipe-samples` (`FaceLandmarkerHelper.kt`) | Apache-2.0 code; check model terms | Only if ML Kit eye landmarks prove too noisy. Iris landmarks are more precise. |

**Plan:**
- Use ML Kit `LANDMARK_MODE_ALL` (left and right eye points) and the camera's focal length.
- Do a one-time calibration: hold the phone at 40 cm and tap. This corrects for the user's own eye spacing.
- Warn below about 30 cm. No new model is needed.

### Heart rate from the camera (fingertip)

| Project | Licence | What to take |
|---|---|---|
| Lens HRV, F-Droid `com.lenshrv.foss` | GPL-3.0 | Reference only: fingertip PPG with HRV. |
| HeartBest, `0ry0n/HeartBest` | Not checked | Reference only: Kotlin, OpenCV and NDK. Too heavy for us. |
| heart_bpm, `KarlMathuthu/heart_bpm` | Not checked | Reference only (Flutter): average red value per frame, then peak detection. |

**Plan:**
- Write our own in Kotlin with no OpenCV: torch on, average red value per frame, band-pass 0.7–3.5 Hz, peak detection, a quality check, and BPM.
- Label the result as a rough estimate, not a medical reading.

### Sound recognition (later)

| Project | Licence | What to take |
|---|---|---|
| MediaPipe audio classifier sample (`google-ai-edge/mediapipe-samples`, YAMNet) | Apache-2.0 code; check model terms | The current way to run YAMNet on Android. |
| TensorFlow Lite audio classification (`tensorflow/examples`, `lite/examples/audio_classification/android`) | Check the repo's LICENSE | Older Task Library version. Prefer MediaPipe. |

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
- Open-source code (see "Reusable open-source code"):
  - Zazen: https://f-droid.org/packages/com.zazen/ ; Zazen Meditation Timer: https://f-droid.org/packages/at.priv.graf.zazentimer/
  - Meditate: https://f-droid.org/packages/io.github.janekbt.Meditate/ ; Meditation: https://f-droid.org/packages/com.nyxkn.meditation/ ;
    exner: https://f-droid.org/en/packages/com.exner.tools.meditationtimer/ ; Medito: https://github.com/meditohq/medito-app
  - Breathly: https://f-droid.org/en/packages/com.mmazzarolo.breathly/ , https://github.com/mmazzarolo/breathly-app
  - ML Kit samples: https://github.com/googlesamples/mlkit ; codelab: https://github.com/android/codelab-mlkit-android
  - MediaPipe samples: https://github.com/google-ai-edge/mediapipe-samples
  - Blink tutorial: https://fritz.ai/blink-detection-on-android-using-firebase-ml-kits-face-detection-api/ ; DriveSafe: https://github.com/BekhruzDev/DriveSafe
  - Screen distance: https://ivanludvig.github.io/tech/calculating-screen-to-face-distance-android ,
    https://github.com/szkxv6/Android-Screen-to-Face-Distance-Measurement
  - Camera heart rate: https://f-droid.org/packages/com.lenshrv.foss/ , https://github.com/0ry0n/HeartBest , https://github.com/KarlMathuthu/heart_bpm
  - TensorFlow Lite audio classification: https://www.tensorflow.org/lite/android/tutorials/audio_classification
