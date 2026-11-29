param (
    [string]$Query,
    [string]$Category,
    [int]$Limit = 15
)

$dataPath = Join-Path $PSScriptRoot "..\data\public-apis.md"
if (-not (Test-Path $dataPath)) {
    Write-Error "Data file not found at $dataPath"
    exit 1
}

$lines = Get-Content -Path $dataPath
$currentCategory = ""
$results = @()

foreach ($line in $lines) {
    if ($line -match "^###\s+(.+)$") {
        $currentCategory = $matches[1].Trim()
        continue
    }

    if ($line.StartsWith("|") -and -not ($line.StartsWith("| API") -or $line.StartsWith("|:---") -or $line.StartsWith("| ---"))) {
        $parts = $line.Split("|") | ForEach-Object { $_.Trim() }
        if ($parts.Count -ge 5) {
            $apiCol = $parts[1]
            $descCol = $parts[2]
            $authCol = $parts[3]
            $httpsCol = $parts[4]
            $corsCol = if ($parts.Count -ge 6) { $parts[5] } else { "" }

            # Match category filter
            if ($Category -and ($currentCategory -notlike "*$Category*")) {
                continue
            }

            # Match query filter
            if ($Query -and ($apiCol -notlike "*$Query*" -and $descCol -notlike "*$Query*" -and $currentCategory -notlike "*$Query*")) {
                continue
            }

            $results += [PSCustomObject]@{
                Category = $currentCategory
                API = $apiCol
                Description = $descCol
                Auth = $authCol
                HTTPS = $httpsCol
                CORS = $corsCol
            }

            if ($results.Count -ge $Limit) {
                break
            }
        }
    }
}

if ($results.Count -eq 0) {
    Write-Output "No public APIs found matching Query='$Query', Category='$Category'."
} else {
    $results | Format-Table -AutoSize -Property Category, API, Description, Auth, HTTPS, CORS
}
