// #121: offline banner copy. An installed PWA that lost the server shows its
// saved shell, so its copy says what that means; the generic copy stays for
// ordinary stream loss in the browser tab.
export function offlineBannerText(installedPwa: boolean): string {
  return installedPwa
    ? "Offline — the installed app is showing its saved shell and cannot reach the Fleet server right now. Runs continue on the device."
    : "Offline — reconnecting to the hub. Runs continue on the device.";
}

// issue-121 review: when the hub cannot be reached at all (installed PWA on its
// saved shell, or a browser tab whose stream died), the app must not render the
// normal workspace — the "genuinely empty" tree/welcome guidance would make no
// sense and its affordances need server data. The full-screen connection-lost
// state reuses the gradient hero and gets this copy instead.
export function connectionLostCopy(installedPwa: boolean): { title: string; body: string } {
  return installedPwa
    ? {
        title: "Cannot reach the Fleet server.",
        body:
          "The installed app is showing its saved shell. Nothing here runs in this window; runs continue on the device. Check the server and retry.",
      }
    : {
        title: "Cannot reach the Fleet server.",
        body:
          "The connection to the hub was lost. Nothing here runs in this window; runs continue on the device. Check the server and retry.",
      };
}
