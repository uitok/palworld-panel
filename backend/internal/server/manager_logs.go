package server

import (
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type LogQuery struct {
	Channel string
	Tail    int
	Search  string
	Level   string
	Since   string
}

type LogResult struct {
	Logs      string `json:"logs"`
	Source    string `json:"source"`
	Available bool   `json:"available"`
	Reason    string `json:"reason,omitempty"`
	UpdatedAt string `json:"updated_at,omitempty"`
}

func (m Manager) Logs(ctx context.Context, query LogQuery) (LogResult, error) {
	channel := strings.ToLower(strings.TrimSpace(query.Channel))
	switch channel {
	case "game":
		return m.fileChannelLogs(ctx, query, "paldefender-game", m.latestGameLogPath)
	case "paldefender-rest":
		return m.fileChannelLogs(ctx, query, "paldefender-rest", m.latestPalDefenderRESTLogPath)
	case "paldefender-summon-damage":
		return m.fileChannelLogs(ctx, query, "paldefender-summon-damage", m.latestPalDefenderSummonDamageLogPath)
	case "paldefender-damage":
		return m.fileChannelLogs(ctx, query, "paldefender-damage", m.latestPalDefenderDamageLogPath)
	case "", "launcher":
	default:
		return LogResult{}, fmt.Errorf("unsupported log channel %q", query.Channel)
	}

	mode, err := m.RuntimeMode(ctx)
	if err != nil {
		return LogResult{}, err
	}
	tail := query.Tail
	logs, fileInfo, fileErr := tailFileInfo(m.cfg.ServerLogPath(), tail)
	if fileErr == nil && fileInfo != nil {
		result := LogResult{
			Logs:      filterLogs(logs, query),
			Source:    "file",
			Available: true,
			UpdatedAt: fileInfo.ModTime().UTC().Format(time.RFC3339Nano),
		}
		if strings.TrimSpace(logs) == "" {
			result.Reason = m.emptyLogReason(ctx)
		}
		return result, nil
	}
	if mode == RuntimeWineDocker {
		dockerLogs, dockerErr := m.runner.Logs(ctx, tail)
		if dockerErr == nil {
			result := LogResult{Logs: filterLogs(dockerLogs, query), Source: "docker", Available: true}
			if strings.TrimSpace(dockerLogs) == "" {
				result.Reason = m.emptyLogReason(ctx)
			}
			return result, nil
		}
	}
	reason := "no_collection_source"
	status, statusErr := m.Status(ctx)
	if statusErr == nil && !status.Container.Exists {
		reason = "not_started"
	}
	return LogResult{Source: "none", Available: false, Reason: reason}, nil
}

func (m Manager) fileChannelLogs(ctx context.Context, query LogQuery, source string, path func() (string, error)) (LogResult, error) {
	logPath, err := path()
	if err != nil {
		return LogResult{}, err
	}
	if logPath == "" {
		return LogResult{Source: "none", Available: false, Reason: "no_collection_source"}, nil
	}
	logs, info, err := tailFileInfo(logPath, query.Tail)
	if err != nil {
		return LogResult{}, err
	}
	result := LogResult{
		Logs:      filterLogs(logs, query),
		Source:    source,
		Available: true,
		UpdatedAt: info.ModTime().UTC().Format(time.RFC3339Nano),
	}
	if strings.TrimSpace(logs) == "" {
		result.Reason = m.emptyLogReason(ctx)
	}
	return result, nil
}

func (m Manager) latestGameLogPath() (string, error) {
	path, err := m.latestLogFile(m.cfg.PalDefenderDir(), filepath.Join("Logs"))
	if err != nil || path != "" {
		return path, err
	}
	return m.latestLogFile(m.cfg.ServerDirectory(), filepath.Join("Pal", "Saved", "Logs"))
}

func (m Manager) latestPalDefenderRESTLogPath() (string, error) {
	return m.latestLogFile(m.cfg.PalDefenderDir(), filepath.Join("Logs", "RESTAPI"))
}

func (m Manager) latestPalDefenderSummonDamageLogPath() (string, error) {
	return m.latestLogFile(m.cfg.PalDefenderDir(), filepath.Join("Logs", "SummonDamage"))
}

func (m Manager) latestPalDefenderDamageLogPath() (string, error) {
	return m.latestLogFile(m.cfg.PalDefenderDir(), filepath.Join("Logs", "Damage"))
}

func (m Manager) latestLogFile(base, relative string) (string, error) {
	root := filepath.Join(base, relative)
	if err := m.cfg.ValidateManagedPath(root, false); err != nil {
		return "", err
	}
	entries, err := os.ReadDir(root)
	if os.IsNotExist(err) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	var selected string
	var selectedTime time.Time
	for _, entry := range entries {
		if entry.IsDir() || !strings.EqualFold(filepath.Ext(entry.Name()), ".log") {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		if selected == "" || info.ModTime().After(selectedTime) {
			selected = filepath.Join(root, entry.Name())
			selectedTime = info.ModTime()
		}
	}
	return selected, nil
}

func (m Manager) emptyLogReason(ctx context.Context) string {
	status, err := m.Status(ctx)
	if err != nil {
		return "no_available_output"
	}
	if status.Container.Status == "running" || status.Container.Status == "starting" || status.Container.Status == "restarting" {
		return "waiting_for_output"
	}
	if !status.Container.Exists {
		return "not_started"
	}
	return "no_available_output"
}

func tailFile(path string, tail int) (string, error) {
	logs, _, err := tailFileInfo(path, tail)
	return logs, err
}

func tailFileInfo(path string, tail int) (string, os.FileInfo, error) {
	if tail <= 0 || tail > 5000 {
		tail = 200
	}
	info, err := os.Stat(path)
	if os.IsNotExist(err) {
		return "", nil, nil
	}
	if err != nil {
		return "", nil, err
	}
	if info.IsDir() {
		return "", nil, fmt.Errorf("log path is a directory")
	}
	file, err := os.Open(path)
	if err != nil {
		return "", nil, err
	}
	defer file.Close()
	const maximumLogTailBytes int64 = 2 * 1024 * 1024
	start := info.Size() - maximumLogTailBytes
	if start < 0 {
		start = 0
	}
	if _, err := file.Seek(start, io.SeekStart); err != nil {
		return "", nil, err
	}
	b, err := io.ReadAll(io.LimitReader(file, maximumLogTailBytes))
	if err != nil {
		return "", nil, err
	}
	if start > 0 {
		if newline := strings.IndexByte(string(b), '\n'); newline >= 0 {
			b = b[newline+1:]
		}
	}
	lines := strings.Split(string(b), "\n")
	if len(lines) > tail {
		lines = lines[len(lines)-tail:]
	}
	return strings.Join(lines, "\n"), info, nil
}

func filterLogs(logs string, query LogQuery) string {
	search := strings.ToLower(strings.TrimSpace(query.Search))
	level := strings.ToLower(strings.TrimSpace(query.Level))
	since := strings.TrimSpace(query.Since)
	if search == "" && level == "" && since == "" {
		return logs
	}
	lines := strings.Split(logs, "\n")
	out := make([]string, 0, len(lines))
	for _, line := range lines {
		lower := strings.ToLower(line)
		if search != "" && !strings.Contains(lower, search) {
			continue
		}
		if level != "" && level != "all" && !strings.Contains(lower, level) {
			continue
		}
		if since != "" && !strings.Contains(line, since) {
			continue
		}
		out = append(out, line)
	}
	return strings.Join(out, "\n")
}
