param(
  [Parameter(Mandatory = $true)]
  [string]$OutputPath
)

$outputDirectory = Split-Path -Parent $OutputPath
New-Item -ItemType Directory -Force -Path $outputDirectory | Out-Null

$voice = New-Object -ComObject SAPI.SpVoice
$englishVoice = $voice.GetVoices() | Where-Object {
  $_.GetDescription() -like "*Zira*"
} | Select-Object -First 1

if ($englishVoice) {
  $voice.Voice = $englishVoice
}

$voice.Rate = -1
$voice.Volume = 100
$stream = New-Object -ComObject SAPI.SpFileStream
$stream.Open($OutputPath, 3, $false)
$voice.AudioOutputStream = $stream
$voice.Speak("Hello, this is a live translation demonstration. VoiceBridge listens to English speech and shows the Chinese translation on screen.") | Out-Null
$stream.Close()
