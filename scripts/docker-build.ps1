<#
.SYNOPSIS
  Builds the Docker image into your local Docker.

.DESCRIPTION
  Runs the type check and unit tests, then builds the image for linux/amd64 and loads it
  into the local Docker, tagged with the current commit and "latest". Nothing is pushed.
  `docker compose up -d` then runs the "latest" image.

.PARAMETER Image
  Image name. Defaults to "octopus-energy-insights", which is what docker-compose.yml runs.

.PARAMETER Tag
  Extra tag for this build. Defaults to the short commit hash, with "-dirty" added when
  there are uncommitted changes.

.PARAMETER SkipTests
  Don't run the type check and unit tests first.

.PARAMETER Up
  After building, run `docker compose up -d` so the app restarts on the new image.

.EXAMPLE
  ./scripts/docker-build.ps1

.EXAMPLE
  ./scripts/docker-build.ps1 -Up

.EXAMPLE
  ./scripts/docker-build.ps1 -Tag v1.0.0
#>
[CmdletBinding()]
param(
  [string]$Image = 'octopus-energy-insights',
  [string]$Tag,
  [switch]$SkipTests,
  [switch]$Up
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

# Run from the repository root, wherever the script is called from.
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
  docker info --format '{{.ServerVersion}}' *> $null
  if ($LASTEXITCODE -ne 0) { throw 'Docker is not running. Start Docker Desktop and try again.' }

  if (-not $Tag) {
    $Tag = (git rev-parse --short HEAD).Trim()
    if (git status --porcelain) {
      $Tag = "$Tag-dirty"
      Write-Warning 'There are uncommitted changes. They will be in the image, which is tagged as dirty.'
    }
  }
  $tags = @("${Image}:$Tag", "${Image}:latest")

  if (-not $SkipTests) {
    Write-Host 'Running the type check and tests...' -ForegroundColor Cyan
    npm run typecheck
    npm test
  }

  $revision = (git rev-parse HEAD).Trim()
  $created = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')

  $buildArgs = @(
    'buildx', 'build',
    '--platform', 'linux/amd64',
    '--label', "org.opencontainers.image.revision=$revision",
    '--label', "org.opencontainers.image.created=$created",
    '--load'
  )
  foreach ($t in $tags) { $buildArgs += @('--tag', $t) }
  $buildArgs += '.'

  Write-Host "Building $($tags -join ', ')..." -ForegroundColor Cyan
  docker @buildArgs

  if (-not $Up) {
    Write-Host "Built $($tags -join ', '). Start it with: docker compose up -d" -ForegroundColor Green
    return
  }

  Write-Host "Built $($tags -join ', '). Starting the app..." -ForegroundColor Cyan
  # Compose only runs the image this script builds when its name is the one in docker-compose.yml.
  if ($Image -ne 'octopus-energy-insights') {
    Write-Warning "docker-compose.yml runs octopus-energy-insights:latest, not ${Image}:latest."
  }
  docker compose up -d
  Write-Host 'The app is running on the new image. Refresh the page with Ctrl+F5.' -ForegroundColor Green
}
finally {
  Pop-Location
}
