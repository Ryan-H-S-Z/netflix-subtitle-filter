# Run as the deployment account or an administrator on the subtitle server.
$ErrorActionPreference = 'Stop'
$file = Join-Path (Split-Path $PSScriptRoot -Parent) 'private\config.json'
$config = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
$secret = Read-Host 'New OpenAI API key' -AsSecureString
if ($secret.Length -eq 0) { throw 'An API key is required.' }
$address = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try {
    $config.apiKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($address)
    $temp = "$file.new"
    $config | ConvertTo-Json | Set-Content -Encoding UTF8 -LiteralPath $temp
    [IO.File]::Replace($temp, $file, [System.Management.Automation.Language.NullString]::Value)
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($address)
    $secret.Dispose()
}
Stop-ScheduledTask -TaskName NetflixSubtitleCache
Start-ScheduledTask -TaskName NetflixSubtitleCache
