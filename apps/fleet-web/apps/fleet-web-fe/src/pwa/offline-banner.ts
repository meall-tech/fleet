// #121: offline banner copy. An installed PWA that lost the server shows its
// saved shell, so its copy says what that means; the generic copy stays for
// ordinary stream loss in the browser tab.
export function offlineBannerText(installedPwa: boolean): string {
  return installedPwa
    ? "Offline — the installed app is showing its saved shell and cannot reach the Fleet server right now. Runs continue on the device."
    : "Offline — reconnecting to the hub. Runs continue on the device.";
}
