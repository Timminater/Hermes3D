# Profile file health

Open **Health** in the headquarters sidebar, select a profile, and choose **Scan profile**. The report reads the seven supported profile text files through the connected gateway using the selected profile ID. A malformed response or read failure appears as **Inaccessible**. A confirmed absence appears as **Missing**.

To capture an approved baseline, review the scan and choose **Review baseline**, then **Approve baseline**. To revise one, select **Scan again**, **Review baseline replacement**, then **Approve replacement**. A complete scan is required. Baselines store SHA-256 hashes of the gateway's UTF-8 text, markers for explicitly absent files, and the approval timestamp. The profile text is read transiently for hashing. Baselines are stored in the browser per gateway connection and profile. The profile files remain under the gateway's ownership.

After approval, **Changed** means the file hash differs, **Unexpected** means a formerly absent file is now present, and **Untracked** means the file is present without a usable baseline. **Missing · approved absence** confirms that an approved absence still holds. The scan covers known profile filenames and only represents the files accessible through the gateway contract.

Health requires an advertised `agents.files.get` method and the browser's SHA-256 API, available on HTTPS and localhost. Native Hermes Agent provides file reads through its profile-file extension. The standalone adapter reads its own agent file store. The demo adapter reads its demo fixtures. A run reads each file independently and reports the observed scan time.

The approved-baseline model draws on the managed-profile drift view in [iamlukethedev/Hermes3D](https://github.com/iamlukethedev/Hermes3D/blob/ff07d55673706ad975df700445122c1643ee979f/src/lib/fleet/managedProfiles.ts).
