package main

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestFetchOnlyIaeaExport(t *testing.T) {
	if !fetchAllowed(iaeaURL) {
		t.Fatal("выгрузка IAEA должна быть разрешена")
	}
	for _, u := range []string{
		"http://www-nds.iaea.org/relnsd/v1/data?fields=ground_states&nuclides=all", // без шифрования
		"https://www-nds.iaea.org/relnsd/v1/data?fields=ground_states&nuclides=all&x=1",
		"https://www-nds.iaea.org/relnsd/v1/data",
		"https://www-nds.iaea.org/",
		"https://www-nds.iaea.org@evil.example/relnsd/v1/data?fields=ground_states&nuclides=all",
		"https://www-nds.iaea.org.evil.example/relnsd/v1/data?fields=ground_states&nuclides=all",
		"https://www-nds.iaea.org:8443/relnsd/v1/data?fields=ground_states&nuclides=all",
		"https://example.com/",
		"file:///C:/Windows/win.ini",
		"",
	} {
		if fetchAllowed(u) {
			t.Errorf("разрешён чужой адрес: %q", u)
		}
		if _, err := download(http.DefaultClient, u); err != errNotAllowed {
			t.Errorf("download(%q) = %v, нужен отказ", u, err)
		}
	}
}

func TestLinksOnlyToIaea(t *testing.T) {
	ok := []string{"https://www-nds.iaea.org/relnsd/vcharthtml/VChartHTML.html", iaeaURL}
	bad := []string{
		"http://www-nds.iaea.org/", "https://example.org/", "https://www-nds.iaea.org@evil.example/",
		"https://user:pw@www-nds.iaea.org/", "javascript:alert(1)", "file:///C:/", "ms-settings:", "mailto:a@b.c",
		"https://www-nds.iaea.org:444/", "\\\\server\\share\\x.exe", "C:\\Windows\\System32\\calc.exe",
	}
	for _, u := range ok {
		if !linkAllowed(u) {
			t.Errorf("ссылка IAEA не открывается: %q", u)
		}
	}
	for _, u := range bad {
		if linkAllowed(u) {
			t.Errorf("открылась бы чужая ссылка: %q", u)
		}
	}
}

func TestPageRequests(t *testing.T) {
	o := "http://127.0.0.1:47811"
	for _, u := range []string{o + "/", o + "/app.js", o, "blob:http://127.0.0.1:47811/abc", "data:image/png;base64,AAAA"} {
		if !pageRequestAllowed(u, o) {
			t.Errorf("свой запрос заблокирован: %q", u)
		}
	}
	for _, u := range []string{"http://127.0.0.1:478110/", "http://127.0.0.1:47812/", "https://example.com/", "http://127.0.0.1:47811.evil.example/",
		"https://www-nds.iaea.org/relnsd/v1/data?fields=ground_states&nuclides=all", "ws://127.0.0.1:47811/", "file:///C:/"} {
		if pageRequestAllowed(u, o) {
			t.Errorf("окно получило бы чужой адрес: %q", u)
		}
	}
}

func TestRedirectOnlyWithinIaea(t *testing.T) {
	req := func(s string) *http.Request { u, _ := url.Parse(s); return &http.Request{URL: u} }
	if err := checkRedirect(req("https://www-nds.iaea.org/relnsd/v1/data?x"), nil); err != nil {
		t.Fatal("переадресация внутри IAEA должна проходить:", err)
	}
	for _, s := range []string{"https://evil.example/", "http://www-nds.iaea.org/", "https://a@www-nds.iaea.org/"} {
		if checkRedirect(req(s), nil) == nil {
			t.Errorf("переадресация на %q прошла", s)
		}
	}
	via := []*http.Request{req(iaeaURL), req(iaeaURL), req(iaeaURL)}
	if checkRedirect(req(iaeaURL), via) == nil {
		t.Error("бесконечная переадресация не остановлена")
	}
	// настоящий клиент тоже не идёт на другой сайт
	evil := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte("evil")) }))
	defer evil.Close()
	jump := httptest.NewServer(http.RedirectHandler(evil.URL, http.StatusFound))
	defer jump.Close()
	if _, err := httpGetText(newFetchClient(), jump.URL, 100); err == nil || !strings.Contains(err.Error(), "переадресация") {
		t.Fatalf("клиент пошёл по переадресации: %v", err)
	}
}

func TestDownloadSizeLimit(t *testing.T) {
	big := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte(strings.Repeat("x", 2000))) }))
	defer big.Close()
	if _, err := httpGetText(http.DefaultClient, big.URL, 1000); err == nil {
		t.Fatal("слишком большой ответ принят")
	}
	if s, err := httpGetText(http.DefaultClient, big.URL, 5000); err != nil || len(s) != 2000 {
		t.Fatalf("обычный ответ: %d %v", len(s), err)
	}
	if _, err := httpGetText(http.DefaultClient, big.URL+"/404", 5000); err != nil && !strings.Contains(err.Error(), "HTTP") {
		t.Fatal(err)
	}
}

func TestPathSet(t *testing.T) {
	dir := t.TempDir()
	a := filepath.Join(dir, "расчёт.hlc")
	var s pathSet
	if s.has(a) || s.has("") {
		t.Fatal("пустой список разрешает запись")
	}
	s.add(a)
	if !s.has(a) || !s.has(filepath.Join(dir, ".", "расчёт.hlc")) {
		t.Fatal("выбранный файл не разрешён")
	}
	if s.has(filepath.Join(dir, "другой.hlc")) || s.has(dir) {
		t.Fatal("разрешён невыбранный файл")
	}
	self := filepath.Join(dir, "self")
	_ = os.MkdirAll(self, 0o755)
	s.addDir(self)
	if !s.has(filepath.Join(self, "x.bin")) || s.has(filepath.Join(self, "sub", "x.bin")) {
		t.Fatal("папка самопроверки: только файлы прямо в ней")
	}
}
