// A test must never sign in to the developer's Verity Harness account. A shell (or a Verity Harness daemon)
// that exports these would point every test runtime at the real Verity Harness CLI login and server, so
// they are removed before any test runs; a test that needs them passes its own values to the
// runtime it starts. Without them, a runtime reads the Verity Harness login only from its own root.
for (const name of [
    "VERITY_HARNESS_HOME_DIR",
    "VERITY_HARNESS_SERVER_URL",
    "VERITY_HARNESS_RELAY_SERVER_URL",
]) {
    delete process.env[name];
}
