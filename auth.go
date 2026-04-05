package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/url"
	"sort"
	"strings"
	"time"
)

// TelegramUser represents the validated user from Telegram initData.
type TelegramUser struct {
	ID        int64  `json:"id"`
	FirstName string `json:"first_name"`
	LastName  string `json:"last_name,omitempty"`
	Username  string `json:"username,omitempty"`
	PhotoURL  string `json:"photo_url,omitempty"`
	Language  string `json:"language_code,omitempty"`
}

// InitDataValidator validates Telegram Mini App initData using HMAC-SHA256.
type InitDataValidator struct {
	secretKey []byte
}

// NewInitDataValidator creates a validator from a bot token.
// The secret key is HMAC-SHA256("WebAppData", bot_token).
func NewInitDataValidator(botToken string) *InitDataValidator {
	mac := hmac.New(sha256.New, []byte("WebAppData"))
	mac.Write([]byte(botToken))
	return &InitDataValidator{secretKey: mac.Sum(nil)}
}

// Validate parses and verifies Telegram initData.
// Returns the authenticated user or an error.
func (v *InitDataValidator) Validate(initData string) (*TelegramUser, error) {
	values, err := url.ParseQuery(initData)
	if err != nil {
		return nil, fmt.Errorf("parse initData: %w", err)
	}

	receivedHash := values.Get("hash")
	if receivedHash == "" {
		return nil, fmt.Errorf("missing hash in initData")
	}

	// Check auth_date freshness (reject if older than 24h)
	authDateStr := values.Get("auth_date")
	if authDateStr != "" {
		var authDate int64
		if _, err := fmt.Sscanf(authDateStr, "%d", &authDate); err == nil {
			if time.Now().Unix()-authDate > 86400 {
				return nil, fmt.Errorf("initData expired")
			}
		}
	}

	// Build data-check-string: sorted key=value pairs, excluding "hash"
	var pairs []string
	for key := range values {
		if key == "hash" {
			continue
		}
		pairs = append(pairs, key+"="+values.Get(key))
	}
	sort.Strings(pairs)
	dataCheckString := strings.Join(pairs, "\n")

	// Compute HMAC-SHA256
	mac := hmac.New(sha256.New, v.secretKey)
	mac.Write([]byte(dataCheckString))
	expectedHash := hex.EncodeToString(mac.Sum(nil))

	if !hmac.Equal([]byte(receivedHash), []byte(expectedHash)) {
		return nil, fmt.Errorf("invalid hash")
	}

	// Parse user JSON
	userJSON := values.Get("user")
	if userJSON == "" {
		return nil, fmt.Errorf("missing user in initData")
	}

	var user TelegramUser
	if err := json.Unmarshal([]byte(userJSON), &user); err != nil {
		return nil, fmt.Errorf("parse user JSON: %w", err)
	}

	return &user, nil
}
