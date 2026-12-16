package api

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"

	"palpanel/internal/pallocalize"
)

func TestCatalogUploadServesOverlayAssetAndResets(t *testing.T) {
	t.Cleanup(pallocalize.ResetOverlay)
	router := newSmokeRouter(t)

	var zipBuf bytes.Buffer
	zw := zip.NewWriter(&zipBuf)
	for name, content := range map[string][]byte{
		"manifest.json":            []byte(`{"version":"1.1.0","game_version":"1.1"}`),
		"pals.zh-CN.json":          []byte(`[{"id":"V11_RoutePal","name":"路由测试帕鲁"}]`),
		"assets/pals/v11_test.png": []byte("fake-png-bytes"),
	} {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write(content); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}

	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	part, err := mw.CreateFormFile("file", "palpanel-catalog-v1.1.0.zip")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = part.Write(zipBuf.Bytes())
	_ = mw.Close()

	req := httptest.NewRequest(http.MethodPost, "/api/system/catalog/upload", &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	authorizeTestRequest(req)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("upload status = %d body = %s", rec.Code, rec.Body.String())
	}

	assetReq := httptest.NewRequest(http.MethodGet, "/assets/pals/v11_test.png", nil)
	assetRec := httptest.NewRecorder()
	router.ServeHTTP(assetRec, assetReq)
	if assetRec.Code != http.StatusOK || assetRec.Body.String() != "fake-png-bytes" {
		t.Fatalf("asset status=%d body=%q", assetRec.Code, assetRec.Body.String())
	}

	resetReq := httptest.NewRequest(http.MethodPost, "/api/system/catalog/reset", nil)
	authorizeTestRequest(resetReq)
	resetRec := httptest.NewRecorder()
	router.ServeHTTP(resetRec, resetReq)
	if resetRec.Code != http.StatusOK {
		t.Fatalf("reset status = %d body = %s", resetRec.Code, resetRec.Body.String())
	}
	var payload map[string]any
	_ = json.Unmarshal(resetRec.Body.Bytes(), &payload)
	if okVal, _ := payload["ok"].(bool); !okVal {
		t.Fatalf("expected ok=true, got %s", resetRec.Body.String())
	}
}
