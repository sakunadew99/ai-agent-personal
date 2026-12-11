# Advanced alarm and porn-free / NoFap tools

Research for Sakuna, 2026-12-12. Two questions:

- What would make the alarm more advanced, and is there open-source code (GitHub, F-Droid) worth reusing?
- What would make the porn-free / NoFap goal more advanced, what does the evidence say, and what code or lists can be
  reused?

**Status (2026-12-12):** built, except the optional parts. Built: alarm items 1 to 3 and porn-free items 1 to 5
(details in `life-improvement-roadmap-2026-12.md`, "Advanced alarm and porn-free tools"). Not built: the type-a-sentence
and NFC challenges, and the partner card.

## Short answer

Sakuna already has most of what the open-source apps offer. These are the real gaps:

**Alarm**

1. **Direct Boot.** This is the biggest gap. If the phone restarts during the night (system update, crash, empty
   battery), no alarm rings until the phone is unlocked. Android clears all alarms on a restart, and Sakuna only
   re-arms them after the first unlock.
2. **Sound choice.** Sakuna always plays the phone's default alarm tone. Studies link melodic alarm sounds to less
   morning grogginess.
3. **Skip next / pause until a date**, for holidays and leave days.
4. *(Optional)* Two new challenges: type a sentence (your own goal), and tap an NFC tag.

**Porn-free / NoFap**

1. **Filter check.** Sakuna can read whether Private DNS is on and which filter it uses. It can then show "Filter on" or
   "Filter off", tick the mission by itself, and warn you if the filter is switched off.
2. **A bigger built-in adult-site list** for when the DNS filter is off. One permissively licensed list exists (the
   Block List Project, Unlicense).
3. **A monthly 6-question self-check (PPCS-6).** This is a validated scale, so progress is measured by more than streak
   days.
4. **Lapse review into an if-then plan.** After a reset, three taps capture what led to it, and Sakuna offers to turn
   the answer into a plan.
5. **Honest lessons:** value conflict, NoFap myths, and ACT-style "noticing" exercises. ACT and CBT have the best
   evidence.

**Do not build:** on-screen NSFW image scanning, a VPN filter, Shizuku tricks, or the Google Sleep API. The reasons are
in each section below.

## What Sakuna has today

### Alarm (`modules/sakuna-alarm`)

- **Scheduling.** `AlarmManager.setAlarmClock` with `USE_EXACT_ALARM`. A status check covers full-screen intents
  (`canUseFullScreenIntent`), notifications, battery, overlay and camera.
- **Re-arming.** Alarms are set again after a restart, an app update, a clock change or a time-zone change.
- **10 challenges:** math, walk, shake, voice, QR/barcode, photo, squats, push-ups, bath, and random.
- **Wake modes:** standard, sunrise (the volume rises over the lead time) and gentle.
- **Smart wake window** (up to 45 minutes). The accelerometer watches for stirring, and the readings stay in memory.
- **Snooze limits.**
- **Guard:** after you turn the alarm off, an "Are you awake?" check, then a backup alarm.
- **Morning proof:** brush, bath and towel.
- **Quiet mode** and **spoken extras**.
- **Wake stats** (`/wake/events`, `/wake/stats`).
- **Test button:** the alarm rings in 10 seconds.
- **ColorOS guidance:** auto launch, lock in recent apps, battery.

### Porn-free / NoFap (`services/discipline.py`, Shield, the Discipline screen)

- **Goals:** porn-free, NoFap, screen, or a custom goal.
- **Check-ins:** ok, urge, motivation and reset. Urge and reset check-ins record a trigger, intensity, the replacement
  you chose, and a note.
- **The 90-day programme:** ranks, phases, a daily mission, a daily lesson and XP.
- **Risk forecast**, from weekday, sleep, early streak, recent urges and your peak hour. A "tricky hour" notification
  goes out at your peak hour.
- **Patterns:** urges by hour and by weekday, and the link to short sleep.
- **SOS mode:** 90 seconds of urge surfing, your why and your plan, a 10-minute "ride it out" timer, lock-apps, and
  calling your partner. It also opens from the home-screen widget.
- **Shield** (Accessibility):
  - Blocklists of apps and websites.
  - A built-in adult filter (`AdultFilter.kt`): about 70 domains, the .xxx, .porn and .adult endings, and 22 words in
    the address bar.
  - Shorts and Reels blocking, "pause before opening", and blocking new apps and unsupported browsers.
- **Strict Mode:** timer, schedule, charger or partner PIN. It also blocks Sakuna's Accessibility switch and its
  uninstall screen.
- **Private DNS help:** the CleanBrowsing Adult and AdGuard Family hostnames, with steps to turn them on.
- **Privacy:** none of this is ever sent to AI, it is not in search, and shared screens show a neutral name.

---

## Part A: Alarm

### A1. Direct Boot: alarms after a night-time restart (reliability)

- **The problem.**
  - Android clears every `AlarmManager` alarm when the phone restarts.
  - Sakuna's `BootReceiver` listens for `BOOT_COMPLETED`, which only arrives after the **first unlock**.
  - So if the phone restarts at 03:00 and nobody unlocks it, the 05:30 alarm never rings.
  - Night-time restarts are common: automatic system updates install at night, and some phones have a scheduled
    restart or power-off setting.
- **What Android offers.**
  - Alarm clocks are a named use case for Direct Boot.
  - Components marked `android:directBootAware="true"` can receive `LOCKED_BOOT_COMPLETED` before the first unlock.
  - Before unlock they can only use **device-protected storage** (`createDeviceProtectedStorageContext()`).
  - Source: [Support Direct Boot mode](https://developer.android.com/privacy-and-security/direct-boot).
- **The fix.**
  - Mark `BootReceiver`, `AlarmReceiver`, `AlarmService` and `AlarmActivity` as `directBootAware`.
  - Add `LOCKED_BOOT_COMPLETED` to the receiver.
  - Keep a copy of the alarm list in device-protected storage, written every time an alarm is saved.
  - Before the first unlock, ring with a built-in tone. A custom ringtone file may sit in locked storage.
- **Reference code.** The AOSP Clock app (DeskClock, Apache-2.0) does exactly this:
  [android.googlesource.com/platform/packages/apps/DeskClock](https://android.googlesource.com/platform/packages/apps/DeskClock/).
  It can be read and adapted.
- **Risk.**
  - The app process starts before unlock. If React Native or Expo start-up touches locked storage, the process could
    crash.
  - Before unlock, only the native ring screen should run (no JavaScript). The ring screen is already native Kotlin.
  - This **needs an Android E2E test**: set a screen lock, restart the emulator, and do not unlock.
  - Challenges that need the camera, health data or JavaScript fall back to math or shake until the first unlock.

### A2. Sound choice: melodic and your own tone

- **Evidence.**
  - In a 2020 PLOS ONE study of 50 people, alarms rated as melodic went with less self-reported morning grogginess
    ("sleep inertia"). Harsh beeps went with more.
  - A follow-up found faster and more accurate responses after melodic alarms.
  - Both studies are small, and the authors call the results preliminary.
  - Sources: [McFarlane et al. 2020](https://dx.doi.org/10.1371/journal.pone.0215788),
    [RMIT summary](https://rmit.edu.au/news/all-news/2021/apr/snooze-blues),
    [PsyPost](https://www.psypost.org/melodic-alarm-clock-sounds-appear-to-counteract-sleep-inertia/).
- **Dawn light** (a sunrise lamp) reduced grogginess complaints in one study.
  - A 2024 multimodal "smart bedroom" alarm (light, sound and temperature) showed no difference on reaction tests.
  - Sakuna's volume-based "sunrise" mode is a reasonable, cheap version.
  - Sources: [2024 review](https://pmc.ncbi.nlm.nih.gov/articles/PMC10969141),
    [Clocks & Sleep 2024](https://www.mdpi.com/2624-5175/6/1/13).
- **Build.**
  - Add 3–4 **built-in melodic tones**, made in code. Shield's `Meditation.kt` already makes bells this way, so no
    sound files are needed, and these tones also work before the first unlock.
  - Add **"Pick a tone"** with Android's own ringtone picker (`RingtoneManager.ACTION_RINGTONE_PICKER`). No new
    package is needed.
  - Escalation stays as it is today: louder steps while nobody touches the screen.

### A3. Skip next and pause until a date

- **What it does:**
  - "Skip next ring" skips one ring of a repeating alarm (a holiday, a day off).
  - "Pause until 2027-01-05" covers leave and trips.
- This is plain code in `AlarmStore` and `AlarmScheduler`. The "next alarm" line shows "skipped" until it is done.
- There is no Sri Lankan holiday or Poya list in the backend yet. A Poya-day auto-skip needs the official gazetted
  dates each year, so it is left as a later, separate idea.

### A4. More challenges (optional)

- **Type a sentence.** You type your own goal or "why" sentence exactly. This doubles as morning motivation. It is
  plain code.
- **NFC tag.** You tap a cheap NFC sticker placed in the bathroom or kitchen. QR already does something similar, but NFC
  works in the dark and without the camera. It uses Android's own NFC API, so no package is needed. It needs the `NFC`
  permission and a phone with NFC.
- AlarmClockXtreme lists 22 dismiss challenges, including typing a phrase, steps, NFC and barcodes. Its licence was not
  confirmed, so it is for ideas only.

### Alarm: not recommended

- **Google Sleep API** (Play services `SleepClassifyEvent` / `SleepSegmentEvent`).
  - It gives a sleep confidence about every 10 minutes, from motion and light. That is too coarse for a 30-minute smart
    window.
  - It adds the `play-services-location` dependency, and Google's codelab for it is marked "Deprecated".
  - Sleep already comes from the Mi Band through Health Connect.
  - Sources: [codelab](https://developer.android.com/codelabs/android-sleep-api),
    [SleepClassifyEvent](https://developers.google.com/android/reference/com/google/android/gms/location/SleepClassifyEvent).
- **"Sleep cycle" 90-minute bedtime calculators.** Real cycle length varies from person to person and from night to
  night. Sakuna's wind-down already plans bedtime from your wake time.
- **YouTube alarm sounds** (as in AlarmClockXtreme). Downloading from YouTube breaks YouTube's terms.

### Android rules check (Sakuna already complies)

- **Exact alarms.** `USE_EXACT_ALARM` is for alarm and calendar apps and is granted on install. Sakuna also declares
  `SCHEDULE_EXACT_ALARM` only up to Android 12L.
  [Android 14 exact alarms](https://developer.android.com/about/versions/14/changes/schedule-exact-alarms).
- **Full-screen intents.**
  - From 2025-01-22, apps targeting Android 14+ keep full-screen intents by default only if they have alarm or calling
    features.
  - Sakuna checks `canUseFullScreenIntent()` and links to the setting.
  - Sources: [AOSP FSI limits](https://source.android.com/docs/core/permissions/fsi-limits),
    [Play policy](https://support.google.com/googleplay/android-developer/answer/13392821).
- **Android 15 boot rule.**
  - A `BOOT_COMPLETED` receiver may not start some foreground-service types, such as media playback.
  - Sakuna's `BootReceiver` only re-arms alarms, so it is not affected.
  - Source: [foreground service changes](https://developer.android.com/develop/background-work/services/fgs/changes).

### Alarm: open-source apps checked

| Project | Licence | Useful for Sakuna | Verdict |
|---|---|---|---|
| [AOSP DeskClock](https://android.googlesource.com/platform/packages/apps/DeskClock/) | Apache-2.0 | Direct Boot receivers, device-protected storage | **Adapt** (A1) |
| [Alarmio](https://www.github.com/fennifith/Alarmio) | Apache-2.0 ([AlternativeTo](https://alternativeto.net/software/alarmio/about)) | Sound picker and slow fade-in | Adapt small parts |
| [NoChoice Alarm](https://f-droid.org/packages/com.qralarm.app/) | GPL-3.0 | QR and math dismiss | Reference only (Sakuna has both) |
| [QRAlarm](https://f-droid.org/en/packages/com.sweak.qralarm) | GPL-3.0 | QR dismiss | Reference only |
| [Fossify Clock](https://www.fossify.org/apps/clock/) | GPL-3.0-only ([IzzyOnDroid](https://apt.izzysoft.de/packages/org.fossify.clock)) | Gradual volume, snooze | Reference only |
| [AlarmClockXtreme](https://sysadmindoc.github.io/projects/AlarmClockXtreme/) | Not confirmed | List of 22 challenges | Ideas only |
| [MathAlarm](https://github.com/t-regbs/MathAlarm) | Not confirmed | Math difficulty levels | Ideas only |
| [fridgecow/smartalarm](https://github.com/fridgecow/smartalarm/wiki/Sleep-Detection) | Not checked (watch app) | Activity-per-minute sleep detection | Ideas only (Sakuna's window works the same way) |

---

## Part B: Porn-free / NoFap

### What the evidence says

- **Therapy.**
  - A 2025 meta-analysis found **CBT and ACT** (Acceptance and Commitment Therapy) supported for problematic
    pornography use. The authors still ask for more and better trials.
    [López-Pinar, Esparza-Reig & Bőthe 2025](https://pubmed.ncbi.nlm.nih.gov/40126561/).
  - An ACT randomized trial (28 men, 12 sessions) helped compared with a waitlist.
    [Crosby & Twohig 2016](https://pubmed.ncbi.nlm.nih.gov/27157029/); earlier work:
    [Twohig & Crosby 2010](https://pubmed.ncbi.nlm.nih.gov/20569778/).
- **Self-help online.**
  - The "Hands-off" program ran for 6 weeks and mixed motivational interviewing, CBT and mindfulness.
  - In a randomized feasibility trial (264 people), it lowered use frequency and craving and raised avoidance
    self-efficacy compared with a waitlist.
  - The authors call it a first step.
  - Sources: [results](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8987418/),
    [protocol](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8939408/).
- **Apps.**
  - A 2022 review coded 170 porn-related apps.
  - Streak tracking was the most common feature (42.4%).
  - Blockers reached the most users but got the **lowest** satisfaction ratings.
  - **None** of the apps showed evidence that it works.
  - Source: [Henry et al. 2022, JMIR Formative Research](https://formative.jmir.org/2022/10/e39869).
  - **Lesson for Sakuna:** a streak alone is not enough. Pair blocking with skills (urge surfing, plans) and measure
    more than days.
- **Two paths to distress.**
  - Problems with porn can come from **dysregulation** (compulsive use) or from **moral incongruence**: use that
    conflicts with your own values, even when use is low.
  - A study of people trying masturbation abstinence found the motivation went mostly with seeing masturbation as
    unhealthy, and with lower trust in science. It went less with signs of compulsive behaviour.
  - **Lesson:** keep the tone shame-free. Let the user say *why*, and do not promise "superpowers".
  - Sources: [Zimmer & Imhoff 2020](https://pubmed.ncbi.nlm.nih.gov/32130561/),
    [full text](https://pmc.ncbi.nlm.nih.gov/articles/PMC7145784),
    [correction](https://link.springer.com/article/10.1007/s10508-020-01722-x).
- **Lapse vs relapse.**
  - Relapse prevention separates a single slip (a lapse) from a full return to the old habit (a relapse).
  - The "abstinence violation effect" turns a lapse into a relapse: guilt, "I've ruined it anyway", and lower
    confidence.
  - Treating the slip as something to learn from is what helps.
  - Mindfulness-based relapse prevention (which includes urge surfing) has trial support.
  - Sources: [MBRP, Witkiewitz, Marlatt & Walker 2005](https://depts.washington.edu/abrc/mbrp/reprints/MBRPAlcoholSUDs2005.pdf),
    [Surfing the urge, Bowen & Marlatt 2009](https://pubmed.ncbi.nlm.nih.gov/20025372/).
  - Sakuna's "reset, not failure" approach fits this.
- **Timing.**
  - Smartphone studies predict lapses from time of day, mood and context; one study reached a median AUC of 0.77.
  - Sakuna's plain-code risk forecast and tricky-hour notification are a simple form of this.
  - Source: [Perski et al. 2024](https://pmc.ncbi.nlm.nih.gov/articles/PMC11343380).

### B1. Filter check (Private DNS status, more filters, Strict Mode warning)

- **Read the status.**
  - On Android 9+, `LinkProperties.getPrivateDnsServerName()` returns the Private DNS hostname in use, and
    `isPrivateDnsActive()` says whether it is on.
  - It needs only `ACCESS_NETWORK_STATE`.
  - Source: [LinkProperties](https://developer.android.com/reference/android/net/LinkProperties).
  - Shield can show "🛡 Filter on: CleanBrowsing" or "Filter off". It can also tick the "turn on the filter" mission
    by itself and add the status to the daily risk reasons.
- **Better filter choices.** Add these two to the current list:
  - **CleanBrowsing Family**: `family-filter-dns.cleanbrowsing.org`. It blocks adult sites and also proxy and VPN
    sites, and it forces SafeSearch on Google, Bing and YouTube.
    [CleanBrowsing filters](https://cleanbrowsing.org/filters),
    [Android setup](https://cleanbrowsing.org/support/mobile/android-private-dns).
  - **Cloudflare for Families**: `family.cloudflare-dns.com` (malware and adult content).
    [Cloudflare setup](https://developers.cloudflare.com/1.1.1.1/setup/),
    [announcement](https://blog.cloudflare.com/introducing-1-1-1-1-for-families/).
- **Strict Mode.**
  - Apps cannot change Private DNS without device-owner rights, so Sakuna cannot lock it.
  - Instead, while Strict Mode is on, Sakuna checks the status every time the screen turns on. If the filter is off,
    it shows a full-screen reminder and records it privately as a "filter off" event.
  - Blocking the Private DNS dialog in Settings through Accessibility is possible but fragile across ColorOS versions.
    It is left out.
- **Caveat.** A browser's own "Secure DNS" setting, a VPN app, or another network can bypass Private DNS. This is why
  the Accessibility filter stays as a second layer.

### B2. A bigger built-in list

- **The gap.** `AdultFilter.kt` has about 70 domains. The DNS filter is the main layer, but the built-in list is the
  backup whenever DNS is off.
- **Lists checked:**

| List | Licence | Verdict |
|---|---|---|
| [Block List Project](https://github.com/blocklistproject/Lists) (`porn.txt`) | Unlicense (per forks; check the LICENSE file) | **Can bundle** |
| [StevenBlack/hosts](https://best-of-web.builder.io/library/StevenBlack/hosts) porn extension | MIT for the tool; the extension pulls other sources with their own licences | Reference; check each source |
| [HaGeZi DNS blocklists](https://github.com/hagezi/dns-blocklists) | GPL-3.0 | Reference only (do not bundle) |
| [columndeeply/hosts](https://github.com/columndeeply/hosts) | Not confirmed; over 10 million domains | No (too big, licence unknown) |

- **Plan.**
  - Bundle the Block List Project porn list as a compressed asset.
  - Look domains up in a sorted hash array, which loads fast and uses little memory, instead of a big `HashSet`.
  - Measure the asset size first. If it is over about 3 MB, keep only domains that are popular enough to matter.

### B3. Monthly self-check (PPCS-6)

- **What it is.** The Problematic Pornography Consumption Scale has a 6-item short form (PPCS-6), with one item for
  each part of the addiction model.
- **Evidence.** It is validated in general and treatment-seeking groups, and in 2024 across 26 languages.
- **Sources:**
  - [PPCS development](https://pubmed.ncbi.nlm.nih.gov/28276929/)
  - [PPCS-6 (Bőthe et al. 2020)](https://doi.org/10.1080/00224499.2020.1716205)
  - [26-language study (2024)](https://researchonline.jcu.edu.au/82594/1/B%C5%91the%20et%20al%202024%20PPU.pdf)
- **Build.**
  - Once a month, the porn-free goal asks the 6 questions (1–7 scale), in about 1 minute.
  - Sakuna stores the total and shows a private trend line: "Your score: 31 → 22 since September".
  - It is **not** a diagnosis. Sakuna shows no cut-off label, only your own trend, plus the existing support text.
- **Data.** This needs a small new table (`discipline_scores`: user, goal, date, the 6 answers, total). That means a
  new migration and an ownership test.
- **Licence note.** The items are published in the papers. Using them in a personal app is fine; check the authors'
  terms before any public release.

### B4. Lapse review into an if-then plan

- **Today:** a reset asks for a trigger, intensity, and "What will you do differently next time?"
- **Add three quick taps:**
  - **Where** were you: bed, bathroom, desk, out?
  - **What happened just before:** phone in bed, a certain app, alone at home, an argument?
  - **How did you feel** (the HALT words)?
- **Then:** "Make this a plan?" fills the existing if-then plan. For example: "If it's 23:00 and I'm in bed with the
  phone, then I put it on the charger in the hall."
- **Patterns:** the Patterns tab gains "Most resets happen: in bed, after scrolling".
- This counters the abstinence violation effect by turning a slip into a lesson. It is plain code and never goes to AI.

### B5. Honest lessons (text only)

Add these lessons to `LESSONS` in `discipline.py`:

- **Values:** "Feeling bad about porn can come from losing control, or from it clashing with your values. Both are real.
  Name your reason."
- **Myths:** "There is no good evidence for NoFap 'superpowers' or a 'flatline'. The real benefits are time, focus and
  sticking to your own values."
- **NoFap choice:** "Masturbation itself isn't harmful. A NoFap goal is a personal choice, not a health rule."
- **ACT noticing:** "Say 'I'm having the thought that I need to look.' The thought is there; you don't have to obey
  it."
- **Urge surfing:** "Urge surfing is part of mindfulness-based relapse prevention, which has been tested in trials."

### B6. Partner summary you share yourself (optional)

- **What it is.** A weekly card with counts only: good days, urges beaten, resets. Notes and triggers are left out. You
  send it yourself through the share sheet. Sakuna **never** sends it on its own.
- **Evidence.** Accountability partners are among the most common app features, but there is no evidence yet that they
  work [Henry 2022](https://formative.jmir.org/2022/10/e39869). This is why it is optional.

### Porn-free: not recommended

- **On-screen NSFW image scanning** (taking screenshots through Accessibility and running a nudity model):
  - It is a serious privacy and battery cost, and the false alarms get in the way.
  - The model licences are unclear:
    - [NudeNet](https://pypi.org/project/NudeNet)'s package lists MIT, but its current models are built on Ultralytics
      YOLOv8 (AGPL-3.0).
    - [GantMan/nsfw_model](https://github.com/GantMan/nsfw_model) lists "other" and has no TFLite build.
  - The DNS filter plus the address-bar filter cover the same ground more cheaply.
- **A VPN-based filter** (like [RethinkDNS](https://f-droid.org/en/packages/com.celzero.bravedns), Apache-2.0).
  - It would conflict with any other VPN and cost battery. Private DNS gives most of the benefit.
  - Keep it as a reference only, in case Private DNS ever stops being enough.
- **Shizuku-based blockers** (like Déchaîner): fragile, and they need wireless debugging.
- **More gamification.** The ranks and XP already exist. The review above suggests streaks alone do little.

### Porn-free: open-source apps checked

| Project | Licence | Useful for Sakuna | Verdict |
|---|---|---|---|
| [DigiPaws](https://github.com/nethical6/digipaws) | GPL-3.0 ([F-Droid](https://f-droid.org/hu/packages/nethical.digipaws/)) | Keyword blocker with a porn mode | Reference only (Sakuna has address-bar words) |
| [Mindful](https://github.com/akaMrNagar/Mindful) | GPL-2.0 (one mirror says GPL-3.0) | Offline wellbeing, internet blocking | Reference only |
| [Nudge](https://f-droid.org/packages/dev.astraedus.nudge/) | F-Droid (open source) | Delay-to-open with breathing | Sakuna already has "pause before opening" |
| [Shorts Blocker](https://github.com/atick-faisal/Shorts-Blocker) | See repo | Hides Shorts and Reels | Sakuna already has this |
| [ClearOS](https://github.com/Dev-Herni/ClearOS) | See repo | A launcher with app limits | Not a fit |
| [RethinkDNS](https://f-droid.org/en/packages/com.celzero.bravedns) | Apache-2.0 | DNS plus a firewall over a VPN | Reference only |
| [Block List Project](https://github.com/blocklistproject/Lists) | Unlicense | Adult domain list | **Bundle** (B2) |

---

## Suggested build order

| Part | What | Size | Schema | Risk |
|---|---|---|---|---|
| 1 | Alarm Direct Boot (A1) | Medium | None | Process start before unlock; needs an E2E test |
| 2 | Alarm sounds, skip next and pause (A2, A3) | Medium | None | Low |
| 3 | Filter check, more filters, Strict reminder (B1) | Small–medium | None | Low |
| 4 | Lapse review, honest lessons (B4, B5) | Small | None (uses existing fields and plans) | Low |
| 5 | PPCS-6 monthly check (B3) | Medium | New table plus migration 0051 | Low |
| 6 | Bigger built-in list (B2) | Medium | None | APK size; measure first |
| 7 | Optional: type-a-sentence and NFC challenges, partner card (A4, B6) | Small each | None | Low |

All of this is plain code. None of the discipline data goes to AI. Nothing is sent automatically.
