"use strict";
// Local staging only. Set the production Worker HTTPS endpoint at approved cutover.
// Never put an admin token in this file.
window.NOTES_API_BASE = ["localhost", "127.0.0.1"].includes(location.hostname)
  ? "http://127.0.0.1:8787" : "";
