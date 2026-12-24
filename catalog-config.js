"use strict";
// Local development or production Worker.
// Never put an admin token in this file.
window.NOTES_API_BASE = ["localhost", "127.0.0.1"].includes(location.hostname)
  ? "http://127.0.0.1:8787" : "https://university-notes-pages-api-20261224.teikyo-notifier.workers.dev";
