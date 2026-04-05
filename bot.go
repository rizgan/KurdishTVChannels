package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"time"
)

const telegramAPI = "https://api.telegram.org/bot"

// Bot handles Telegram bot interactions via long polling.
type Bot struct {
	token  string
	appURL string
	client *http.Client
}

// NewBot creates a new Telegram bot instance.
func NewBot(token, appURL string) *Bot {
	return &Bot{
		token:  token,
		appURL: appURL,
		client: &http.Client{Timeout: 60 * time.Second},
	}
}

// Update represents an incoming Telegram update.
type Update struct {
	UpdateID int64    `json:"update_id"`
	Message  *Message `json:"message,omitempty"`
}

// Message represents a Telegram message.
type Message struct {
	MessageID int64  `json:"message_id"`
	Chat      Chat   `json:"chat"`
	Text      string `json:"text"`
}

// Chat represents a Telegram chat.
type Chat struct {
	ID int64 `json:"id"`
}

// StartPolling begins long-polling for updates.
// Exits when ctx is cancelled.
func (b *Bot) StartPolling(ctx context.Context) {
	var offset int64

	log.Println("Bot polling started")

	for {
		select {
		case <-ctx.Done():
			log.Println("Bot polling stopped")
			return
		default:
		}

		updates, err := b.getUpdates(ctx, offset)
		if err != nil {
			log.Printf("getUpdates error: %v", err)
			// Back off on error, but respect context cancellation
			select {
			case <-ctx.Done():
				return
			case <-time.After(3 * time.Second):
			}
			continue
		}

		for _, u := range updates {
			offset = u.UpdateID + 1
			if u.Message != nil {
				b.handleMessage(ctx, u.Message)
			}
		}
	}
}

func (b *Bot) getUpdates(ctx context.Context, offset int64) ([]Update, error) {
	url := fmt.Sprintf("%s%s/getUpdates?offset=%d&timeout=30", telegramAPI, b.token, offset)

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, fmt.Errorf("create request: %w", err)
	}

	resp, err := b.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("do request: %w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("read body: %w", err)
	}

	var result struct {
		OK     bool     `json:"ok"`
		Result []Update `json:"result"`
	}
	if err := json.Unmarshal(body, &result); err != nil {
		return nil, fmt.Errorf("unmarshal updates: %w", err)
	}

	if !result.OK {
		return nil, fmt.Errorf("telegram API error: %s", body)
	}

	return result.Result, nil
}

func (b *Bot) handleMessage(ctx context.Context, msg *Message) {
	switch msg.Text {
	case "/start":
		b.sendWelcome(ctx, msg.Chat.ID)
	case "/help":
		b.sendHelp(ctx, msg.Chat.ID)
	default:
		b.sendHelp(ctx, msg.Chat.ID)
	}
}

func (b *Bot) sendWelcome(ctx context.Context, chatID int64) {
	text := "📡 *Kurdish TV*\n\nWatch Kurdish TV channels live\\!\nTap the button below to open the app\\."

	keyboard := map[string]any{
		"inline_keyboard": [][]map[string]any{
			{
				{
					"text": "📺 Open Kurdish TV",
					"web_app": map[string]string{
						"url": b.appURL,
					},
				},
			},
		},
	}

	b.sendMessage(ctx, chatID, text, keyboard)
}

func (b *Bot) sendHelp(ctx context.Context, chatID int64) {
	text := "📡 *Kurdish TV Bot*\n\n" +
		"/start \\- Open the TV app\n" +
		"/help \\- Show this message\n\n" +
		"Tap the button below to watch live Kurdish channels\\!"

	keyboard := map[string]any{
		"inline_keyboard": [][]map[string]any{
			{
				{
					"text": "📺 Open Kurdish TV",
					"web_app": map[string]string{
						"url": b.appURL,
					},
				},
			},
		},
	}

	b.sendMessage(ctx, chatID, text, keyboard)
}

func (b *Bot) sendMessage(ctx context.Context, chatID int64, text string, replyMarkup map[string]any) {
	payload := map[string]any{
		"chat_id":    chatID,
		"text":       text,
		"parse_mode": "MarkdownV2",
	}
	if replyMarkup != nil {
		payload["reply_markup"] = replyMarkup
	}

	body, err := json.Marshal(payload)
	if err != nil {
		log.Printf("marshal message: %v", err)
		return
	}

	url := fmt.Sprintf("%s%s/sendMessage", telegramAPI, b.token)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		log.Printf("create sendMessage request: %v", err)
		return
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := b.client.Do(req)
	if err != nil {
		log.Printf("sendMessage error: %v", err)
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		respBody, _ := io.ReadAll(resp.Body)
		log.Printf("sendMessage failed (%d): %s", resp.StatusCode, respBody)
	}
}
