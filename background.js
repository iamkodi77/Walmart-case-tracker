'use strict';

/* =====================================================================
   CaseTrack — background service worker

   The extension has no toolbar popup. Every click on the toolbar icon
   opens CaseTrack in its own window.
   ===================================================================== */

const WINDOW_URL = chrome.runtime.getURL('popup.html');
const WINDOW_WIDTH = 460;
const WINDOW_HEIGHT = 680;

chrome.action.onClicked.addListener(() => {
  chrome.windows.create({
    url: WINDOW_URL,
    type: 'popup',
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    focused: true,
  }).catch((err) => {
    console.error('CaseTrack: could not open the window', err);
  });
});
