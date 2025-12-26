# ============================================
# Set Telegram Webhook with Secret Token
# PowerShell version for Windows
# ============================================

Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  TbiliDog - Telegram Webhook Setup" -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan
Write-Host ""

# Try to load from .env.local
$envFile = ".env.local"
if (Test-Path $envFile) {
    Write-Host "Found .env.local, loading variables..." -ForegroundColor Green
    Get-Content $envFile | ForEach-Object {
        if ($_ -match "^([^#][^=]+)=(.*)$") {
            [Environment]::SetEnvironmentVariable($matches[1], $matches[2], "Process")
        }
    }
}

# Get bot token
$botToken = $env:TELEGRAM_BOT_TOKEN
if (-not $botToken) {
    Write-Host "TELEGRAM_BOT_TOKEN not found in environment" -ForegroundColor Yellow
    $botToken = Read-Host "Enter your Telegram Bot Token"
}

# Get webhook URL
$webhookUrl = Read-Host "Enter webhook URL (e.g., https://your-app.vercel.app/api/telegram/forum)"

if (-not $webhookUrl) {
    Write-Host "Error: Webhook URL is required" -ForegroundColor Red
    exit 1
}

# Generate or get secret
$webhookSecret = $env:TELEGRAM_WEBHOOK_SECRET
if (-not $webhookSecret) {
    Write-Host ""
    Write-Host "No TELEGRAM_WEBHOOK_SECRET found." -ForegroundColor Yellow
    $generateSecret = Read-Host "Generate new secret? (y/n)"

    if ($generateSecret -eq "y" -or $generateSecret -eq "Y") {
        # Generate random hex string
        $bytes = New-Object byte[] 32
        [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
        $webhookSecret = -join ($bytes | ForEach-Object { $_.ToString("x2") })

        Write-Host ""
        Write-Host "Generated new secret:" -ForegroundColor Green
        Write-Host $webhookSecret -ForegroundColor Yellow
        Write-Host ""
        Write-Host "IMPORTANT: Add this to your Vercel environment variables:" -ForegroundColor Red
        Write-Host "TELEGRAM_WEBHOOK_SECRET=$webhookSecret"
        Write-Host ""
    } else {
        $webhookSecret = Read-Host "Enter your webhook secret"
    }
}

if (-not $webhookSecret) {
    Write-Host "Error: Webhook secret is required" -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  Setting webhook..." -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "URL: $webhookUrl"
Write-Host "Secret: $($webhookSecret.Substring(0, 10))..."
Write-Host ""

# Prepare request body
$body = @{
    url = $webhookUrl
    secret_token = $webhookSecret
    allowed_updates = @("message", "callback_query", "edited_message")
    drop_pending_updates = $false
} | ConvertTo-Json

# Set webhook
try {
    $response = Invoke-RestMethod -Uri "https://api.telegram.org/bot$botToken/setWebhook" `
        -Method Post `
        -ContentType "application/json" `
        -Body $body

    Write-Host "Response from Telegram:"
    $response | ConvertTo-Json -Depth 5

    if ($response.ok -eq $true) {
        Write-Host ""
        Write-Host "============================================" -ForegroundColor Green
        Write-Host "  Webhook set successfully!" -ForegroundColor Green
        Write-Host "============================================" -ForegroundColor Green
        Write-Host ""
        Write-Host "Next steps:"
        Write-Host "1. Add to Vercel environment variables:"
        Write-Host "   TELEGRAM_WEBHOOK_SECRET=$webhookSecret" -ForegroundColor Yellow
        Write-Host ""
        Write-Host "2. Redeploy your Vercel app"
        Write-Host ""

        # Get webhook info
        Write-Host "Current webhook info:"
        $info = Invoke-RestMethod -Uri "https://api.telegram.org/bot$botToken/getWebhookInfo"
        $info.result | ConvertTo-Json -Depth 5
    } else {
        Write-Host ""
        Write-Host "============================================" -ForegroundColor Red
        Write-Host "  Failed to set webhook!" -ForegroundColor Red
        Write-Host "============================================" -ForegroundColor Red
    }
} catch {
    Write-Host "Error: $_" -ForegroundColor Red
    exit 1
}
