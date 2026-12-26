# AETHERIA — Push Missing Modules (smart-exam-scanner + question-banks) to webonthi root
# Does NOT overwrite index.html! Commits once, prints Commit SHA, and checks live HTTP status.

$ErrorActionPreference = "Stop"
$owner = "lehuunam1202create"
$repoName = "webonthi"
$branch = "main"
$base = "C:\Users\DELL\.gemini\antigravity\scratch\aetheria"
$pagesBase = "https://$owner.github.io/$repoName"

$requiredFiles = @(
  "smart-exam-scanner/scanner-styles.css",
  "smart-exam-scanner/scanner-core.js",
  "smart-exam-scanner/scanner-ocr-router.js",
  "smart-exam-scanner/scanner-image-extractor.js",
  "smart-exam-scanner/scanner-parser.js",
  "smart-exam-scanner/scanner-fervid-bridge.js",
  "smart-exam-scanner/factory-learning-lab.js",
  "smart-exam-scanner/factory-pdf-splitter.js",
  "smart-exam-scanner/factory-admin-center.js",
  "smart-exam-scanner/vault-manager.js",
  "smart-exam-scanner/manifest-loader.js",
  "smart-exam-scanner/open-workspace.js",
  "smart-exam-scanner/ai-chat-uploader.js",
  "smart-exam-scanner/ai-workspace-engine.js",
  "smart-exam-scanner/ai-operating-v3.js",
  "smart-exam-scanner/gemini-mini-chat.js",
  "smart-exam-scanner/scanner-ui.js",
  "question-banks/manifest.json",
  "question-banks/hoa12/nh518_2027/v1.json"
)

Write-Host "1) Kiem tra file local..." -ForegroundColor Cyan
foreach ($rel in $requiredFiles) {
  $full = Join-Path $base ($rel -replace '/', '\')
  if (-not (Test-Path $full)) {
    Write-Host "THIEU FILE: $full" -ForegroundColor Red
    exit 1
  }
}
Write-Host "   Du $($requiredFiles.Count) file bat buoc (khop ten & hoa/thuong)." -ForegroundColor Green

$tmp = "$env:TEMP\webonthi_modules_push"
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
git clone --depth 1 "https://github.com/$owner/$repoName.git" $tmp

Write-Host "2) Copy smart-exam-scanner/ va question-banks/ vao goc repo (KHONG cham index.html)..." -ForegroundColor Cyan
Copy-Item (Join-Path $base "smart-exam-scanner") (Join-Path $tmp "smart-exam-scanner") -Recurse -Force
Copy-Item (Join-Path $base "question-banks") (Join-Path $tmp "question-banks") -Recurse -Force

Set-Location $tmp
git add smart-exam-scanner question-banks
$changes = git status --porcelain
if (-not $changes) {
  Write-Host "   Khong co thay doi moi (cac thu muc da co tren repo)." -ForegroundColor Yellow
} else {
  git commit -m "fix: upload missing smart-exam-scanner and question-banks modules"
  git push origin $branch
  $sha = git rev-parse HEAD
  Write-Host "   PUSH OK — Commit SHA: $sha" -ForegroundColor Green
  Write-Host "   Cho 60 giay de GitHub Pages cap nhat..." -ForegroundColor Yellow
  Start-Sleep -Seconds 60
}

Write-Host "3) Kiem tra HTTP status tren GitHub Pages..." -ForegroundColor Cyan
$okCount = 0
foreach ($rel in $requiredFiles) {
  $url = "$pagesBase/$rel"
  try {
    $resp = Invoke-WebRequest -Uri $url -Method Head -UseBasicParsing -TimeoutSec 15
    Write-Host "   [$([int]$resp.StatusCode)] $url" -ForegroundColor Green
    if ([int]$resp.StatusCode -eq 200) { $okCount++ }
  } catch {
    $code = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { "ERR" }
    Write-Host "   [$code] $url" -ForegroundColor Red
  }
}
Write-Host "Tong ket: $okCount / $($requiredFiles.Count) URL tra ve HTTP 200." -ForegroundColor Cyan
