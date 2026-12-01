<#
.SYNOPSIS
  Shoot tethered hardware test (docs/TETHER-HARDWARE-TEST.md): which cameras Windows sees on USB, and which driver
  holds each one. Read only: it changes no driver and no setting, and sends nothing anywhere.

.DESCRIPTION
  Run with the camera plugged in by USB and switched on. Paste the output into the results table.
  Camera makers' USB vendor ids: Nikon 04B0, Canon 04A9, Sony 054C, Fujifilm 04CB, Panasonic 04DA, OM System 07B4.
#>
$ErrorActionPreference = 'Continue'
$makers = @{ '04B0' = 'Nikon'; '04A9' = 'Canon'; '054C' = 'Sony'; '04CB' = 'Fujifilm'; '04DA' = 'Panasonic'; '07B4' = 'OM System'; '1A98' = 'Leica' }

Write-Output "Tether check  $(Get-Date -Format 'yyyy-MM-dd HH:mm')  $([System.Environment]::OSVersion.VersionString)"
$found = 0
foreach ($device in Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue) {
  if ($device.InstanceId -notmatch 'VID_([0-9A-F]{4})&PID_([0-9A-F]{4})') { continue }
  $vid = $Matches[1]; $productId = $Matches[2]
  $isMaker = $makers.ContainsKey($vid)
  # Webcams (class Camera, usbvideo) are not still cameras and are left out.
  $isCamera = $device.Class -in @('WPD', 'Image')
  if (-not ($isMaker -or $isCamera)) { continue }
  $found++
  $service = (Get-PnpDeviceProperty -InstanceId $device.InstanceId -KeyName 'DEVPKEY_Device_Service' -ErrorAction SilentlyContinue).Data
  $driver = (Get-PnpDeviceProperty -InstanceId $device.InstanceId -KeyName 'DEVPKEY_Device_DriverDesc' -ErrorAction SilentlyContinue).Data
  $maker = if ($isMaker) { $makers[$vid] } else { 'other' }
  Write-Output ''
  Write-Output "Device:   $($device.FriendlyName)"
  Write-Output "Maker:    $maker (VID $vid, PID $productId)"
  Write-Output "Class:    $($device.Class)   Status: $($device.Status)"
  Write-Output "Driver:   $driver   Service: $service"
  $holder = switch -Regex ("$service $driver") {
    'WinUSB' { 'WinUSB: InFlight''s USB link can open this camera.'; break }
    'WUDFWpdMtp|WpdMtp|WUDFRd|MTP|WPD' { 'Windows'' own camera driver (WPD/MTP): InFlight''s USB link cannot open it yet. Camera Wi-Fi is not affected.'; break }
    'usbccgp' { 'USB composite parent: look at the camera''s own entry below or above.'; break }
    default { 'Not known: please paste this whole output into the results.' }
  }
  Write-Output "Means:    $holder"
}
if ($found -eq 0) {
  Write-Output ''
  Write-Output 'No camera found on USB. Check the cable (a data cable, not charge-only), switch the camera on, and if it asks how to connect, choose MTP/PTP.'
}
