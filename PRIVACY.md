# Device Lab privacy policy

_Last updated: 24 November 2026_

Device Lab is a free Chrome extension that shows the current web page inside device frames (phones, tablets, laptops and desktops) and lets you save screenshots and screen recordings of it.

## The short version

Device Lab does not collect, send, sell or share any of your data. Everything happens in Chrome on your own computer.

## What Device Lab does not do

- It has no account and no sign-up.
- It has no ads, analytics or tracking.
- It does not send any data to any server. Device Lab has no server.
- It does not read your browsing history.
- It does nothing until you click the Device Lab icon, and then only on that one tab.

## What is saved on your computer

Device Lab saves a few settings with Chrome's own storage, on your computer only, so they are still there next time:

- the last device you used and your recent devices
- the colour you chose for each device
- your screenshot options (mode, format and background)
- your recording options (screen or frame, background, camera corner and size, quality, frame rate, countdown, auto-scroll and whether the microphone and page audio are on)
- whether you have allowed the microphone and the camera for Device Lab
- custom devices you added
- whether Focus mode was on

You can remove all of it at any time by removing the extension from Chrome.

## Screenshots

Screenshots are made on your computer. They are only saved where you choose, or copied to your clipboard when you click Copy. Device Lab never uploads them.

## Recordings

When you press Record, Device Lab records one device, its screen or the device with its frame, and nothing else, as a video on your computer. If you turn them on, it also records your microphone, the sound the page plays, and your camera in a small circle over the device. Chrome asks your permission for the microphone and the camera the first time. Nothing is recorded unless you start a recording, and the microphone and camera are only used while you record.

The camera circle is shown inside a small Device Lab frame on the page. The site you are on cannot see or read the camera picture; it only learns whether the frame could start the camera.

The finished video is kept in Chrome's storage on your computer so you can preview and download it. It is deleted when you download or discard it, and automatically after 24 hours. Device Lab never uploads recordings, and never sends them anywhere.

## Pages shown in the device frames

The page shown inside a device is the same page you are already on, loaded by Chrome in the usual way. To let sites that normally block frames appear inside the device, Device Lab removes that block only for the tab you clicked, only for the same site, and only while Device Lab is open there.

## Permissions

- **activeTab**: to work on the tab where you clicked the icon, and to take screenshots when you ask.
- **scripting**: to add the Device Lab panel to that tab.
- **storage**: to save the settings listed above on your computer.
- **tabCapture**: to record the video (and the page's sound, if you turn it on) of the tab where you clicked the icon, only when you press Record.
- **offscreen**: to run the recorder in a hidden page, because Chrome does not allow recording in the background worker.
- **declarativeNetRequestWithHostAccess**: to let the current site show inside the device frames, as described above.

## Changes

If this policy changes, the new version will be posted here with a new date.

## Contact

Questions? Open an issue at https://github.com/sameeraherath/Device-Lab/issues.
