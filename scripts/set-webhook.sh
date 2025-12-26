#!/bin/bash
# ============================================
# Set Telegram Webhook with Secret Token
# ============================================

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo "============================================"
echo "  TbiliDog - Telegram Webhook Setup"
echo "============================================"
echo ""

# Check if .env.local exists and source it
if [ -f ".env.local" ]; then
    echo -e "${GREEN}Found .env.local, loading variables...${NC}"
    export $(grep -v '^#' .env.local | xargs)
fi

# Prompt for bot token if not set
if [ -z "$TELEGRAM_BOT_TOKEN" ]; then
    echo -e "${YELLOW}TELEGRAM_BOT_TOKEN not found in environment${NC}"
    read -p "Enter your Telegram Bot Token: " TELEGRAM_BOT_TOKEN
fi

# Prompt for webhook URL
read -p "Enter webhook URL (e.g., https://your-app.vercel.app/api/telegram/forum): " WEBHOOK_URL

if [ -z "$WEBHOOK_URL" ]; then
    echo -e "${RED}Error: Webhook URL is required${NC}"
    exit 1
fi

# Generate or use existing secret
if [ -z "$TELEGRAM_WEBHOOK_SECRET" ]; then
    echo ""
    echo -e "${YELLOW}No TELEGRAM_WEBHOOK_SECRET found.${NC}"
    read -p "Generate new secret? (y/n): " GENERATE_SECRET

    if [ "$GENERATE_SECRET" = "y" ] || [ "$GENERATE_SECRET" = "Y" ]; then
        TELEGRAM_WEBHOOK_SECRET=$(openssl rand -hex 32)
        echo ""
        echo -e "${GREEN}Generated new secret:${NC}"
        echo -e "${YELLOW}$TELEGRAM_WEBHOOK_SECRET${NC}"
        echo ""
        echo -e "${RED}IMPORTANT: Add this to your Vercel environment variables:${NC}"
        echo "TELEGRAM_WEBHOOK_SECRET=$TELEGRAM_WEBHOOK_SECRET"
        echo ""
    else
        read -p "Enter your webhook secret: " TELEGRAM_WEBHOOK_SECRET
    fi
fi

if [ -z "$TELEGRAM_WEBHOOK_SECRET" ]; then
    echo -e "${RED}Error: Webhook secret is required${NC}"
    exit 1
fi

echo ""
echo "============================================"
echo "  Setting webhook..."
echo "============================================"
echo ""
echo "URL: $WEBHOOK_URL"
echo "Secret: ${TELEGRAM_WEBHOOK_SECRET:0:10}..."
echo ""

# Set the webhook
RESPONSE=$(curl -s -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
    -H "Content-Type: application/json" \
    -d "{
        \"url\": \"${WEBHOOK_URL}\",
        \"secret_token\": \"${TELEGRAM_WEBHOOK_SECRET}\",
        \"allowed_updates\": [\"message\", \"callback_query\", \"edited_message\"],
        \"drop_pending_updates\": false
    }")

echo "Response from Telegram:"
echo "$RESPONSE" | python3 -m json.tool 2>/dev/null || echo "$RESPONSE"

# Check if successful
if echo "$RESPONSE" | grep -q '"ok":true'; then
    echo ""
    echo -e "${GREEN}============================================${NC}"
    echo -e "${GREEN}  Webhook set successfully!${NC}"
    echo -e "${GREEN}============================================${NC}"
    echo ""
    echo "Next steps:"
    echo "1. Add to Vercel environment variables:"
    echo "   TELEGRAM_WEBHOOK_SECRET=$TELEGRAM_WEBHOOK_SECRET"
    echo ""
    echo "2. Redeploy your Vercel app"
    echo ""

    # Get webhook info
    echo "Current webhook info:"
    curl -s "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/getWebhookInfo" | python3 -m json.tool 2>/dev/null
else
    echo ""
    echo -e "${RED}============================================${NC}"
    echo -e "${RED}  Failed to set webhook!${NC}"
    echo -e "${RED}============================================${NC}"
    exit 1
fi
