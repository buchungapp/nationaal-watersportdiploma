/// <reference path=".snaplet/snaplet.d.ts" />
import { defineConfig } from "snaplet";

export default defineConfig({
  select: {
    $default: false,
    public: {
      $default: true,
      country: "structure",
    },
    auth: {
      $default: "structure",
      identities: true,
      users: true,
    },
    storage: true,
    // Login accounts only. Sessions, login codes and rate-limit counters
    // are never copied.
    better_auth: {
      $default: "structure",
      user: true,
    },
  },
  transform: {
    $mode: "unsafe",
  },
});
