# Mobile chat workspace (R45)

On phones and narrow touch screens, open **Chat** in the Office and choose a local or remote agent from the picker. Enter inserts a line break and **Send** submits the message. The picker, the composer and **Close chat** fit inside the visual viewport as the software keyboard opens. Close chat to return to the Office and its Headquarters sidebar. The local composer in Agents follows the same mobile keyboard rules.

The chat follows `visualViewport` changes at normal zoom and uses the dynamic viewport when that API is unavailable. The layout includes safe-area padding. Mobile handoff fields expand on request. Desktop Enter-to-send and Shift+Enter remain available, and IME composition keys leave the draft alone.

Unsent text is kept in the current screen’s memory. Switching agents or closing and reopening the Office chat restores each conversation’s draft. A page reload ends the draft session. Studio preferences and browser storage do not contain draft text.

The viewport and compose behavior draw from the donor’s mobile workspace changes. [3c6f2ca](https://github.com/onursi/Hermes3D/commit/3c6f2caf9145c19a13ea4c4fdcca3232f7cdda51)
