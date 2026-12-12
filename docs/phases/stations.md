# HQ workstations and room audio (R50 and R51)

Open **Stations** in the HQ sidebar to visit the GitHub terminal, QA lab, phone booth or messaging booth. The pixel office offers an explicit **Open … in 3D** action for each station. This saves 3D as the renderer preference. Use the 2D switch to return to the pixel office. Shortcuts use the current 3D layout. If a workstation is unavailable, the sidebar explains what prevented it from opening.

The GitHub terminal waits for **Load GitHub** before fetching the review queue from the existing connector. The QA shortcut opens the existing workbench. The phone and messaging booths wait for **Start simulation** and use sample data. The HQ phone simulation omits speech playback. The simulations do not dial a phone, send a message or invoke an agent. The existing agent-triggered workflows continue through their own controls.

**Room sound effects** is off by default. Turning it on plays short, synthesized cues at workstations, the Kanban board and the standup table after an audio-unlocking browser gesture. One **Room volume** control applies to the spatial cues. Stereo position and intensity depend on the scene camera's position relative to the station. Muting, closing or changing rooms, hiding the page and leaving the renderer stop the active cue. Settings are stored in the browser, independently of voice replies, booth speech and booth sound effects. The stream renderer is silent.

The launcher was adapted from [the donor's workstation change `4f54f56b9`](https://github.com/DavidChnn/Hermes3D/commit/4f54f56b9a5ec76316e43222cdb81589a6da1a7c). The sound cues are synthesized in the browser, informed by [onursi/Hermes3D `ad96339`](https://github.com/onursi/Hermes3D/commit/ad963390f6c2eaaafa72f1e9245153a9f00348ee).
