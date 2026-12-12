// Что программе разрешено в сети и на диске. Файл общий для Windows и для проверок (go test на Linux).
//
// Сеть: программа скачивает только выгрузку IAEA (Данные → Обновить данные IAEA) и только по https
// с проверкой сертификата системой Windows. Переадресация на другие сайты не выполняется. Ссылки из окна
// открываются в браузере, только если ведут на сайт IAEA. Окно программы само в сеть не ходит: ему разрешены
// только файлы со своего сервера на 127.0.0.1 (см. lockDown в main_windows.go и заголовки в server.go).
//
// Диск: без диалога страница может записывать только в файлы, которые пользователь в этом запуске сам выбрал
// в диалоге «Открыть» или «Сохранить» (или открыл двойным щелчком). Для остальных путей показывается диалог.
package main

import (
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

const (
	// iaeaURL — единственный адрес, который программа скачивает. Тот же адрес — в web/app.js (IAEA_URL),
	// desktop/main.js и android/…/MainActivity.java; совпадение сверяет tests/check_security.js.
	iaeaURL  = "https://www-nds.iaea.org/relnsd/v1/data?fields=ground_states&nuclides=all"
	iaeaHost = "www-nds.iaea.org"
	// maxDownload — выгрузка IAEA занимает 1–3 МБ; больше 32 МБ — не она.
	maxDownload  = 32 << 20
	maxRedirects = 3
)

var errNotAllowed = errors.New("Адрес не разрешён")

// fetchAllowed — можно ли скачать адрес: только выгрузка IAEA, строка в точности.
func fetchAllowed(u string) bool { return u == iaeaURL }

// iaeaURLOK — адрес на сайте IAEA по https, без логина в адресе и без нестандартного порта.
func iaeaURLOK(x *url.URL) bool {
	return x != nil && x.Scheme == "https" && x.Host == iaeaHost && x.User == nil && x.Opaque == ""
}

// linkAllowed — какие ссылки из окна открываются в браузере: только страницы сайта IAEA.
func linkAllowed(u string) bool {
	if len(u) > 2048 {
		return false
	}
	x, err := url.Parse(u)
	return err == nil && iaeaURLOK(x)
}

// pageRequestAllowed — что может загружать окно программы: файлы своего сервера (origin вида
// http://127.0.0.1:47811), а также blob: и data: — их создаёт сама страница (картинка схемы, сохранение).
func pageRequestAllowed(u, origin string) bool {
	if strings.HasPrefix(u, "blob:") || strings.HasPrefix(u, "data:") {
		return true
	}
	return u == origin || strings.HasPrefix(u, origin+"/")
}

// checkRedirect — переадресация только внутри сайта IAEA по https и не больше трёх раз.
func checkRedirect(req *http.Request, via []*http.Request) error {
	if len(via) >= maxRedirects {
		return errors.New("слишком много переадресаций")
	}
	if !iaeaURLOK(req.URL) {
		return fmt.Errorf("переадресация на другой сайт запрещена: %s", req.URL.Host)
	}
	return nil
}

// newFetchClient — https-клиент для выгрузки IAEA: TLS 1.2 и новее, сертификат проверяет система,
// прокси — из переменных окружения, общее время — не больше 90 секунд.
func newFetchClient() *http.Client {
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.TLSClientConfig = &tls.Config{MinVersion: tls.VersionTLS12}
	tr.ForceAttemptHTTP2 = true
	tr.MaxResponseHeaderBytes = 64 << 10
	tr.ResponseHeaderTimeout = 45 * time.Second
	return &http.Client{Transport: tr, Timeout: 90 * time.Second, CheckRedirect: checkRedirect}
}

// download скачивает разрешённый адрес и возвращает текст. Слишком большой ответ — ошибка, а не обрезанный файл.
func download(c *http.Client, u string) (string, error) {
	if !fetchAllowed(u) {
		return "", errNotAllowed
	}
	return httpGetText(c, u, maxDownload)
}

func httpGetText(c *http.Client, u string, limit int64) (string, error) {
	r, err := c.Get(u)
	if err != nil {
		return "", fmt.Errorf("Нет связи с IAEA: %w", err)
	}
	defer r.Body.Close()
	if r.StatusCode != http.StatusOK {
		return "", fmt.Errorf("HTTP %d", r.StatusCode)
	}
	if r.TLS == nil && r.Request != nil && r.Request.URL.Scheme == "https" {
		return "", errors.New("ответ пришёл без шифрования")
	}
	if r.ContentLength > limit {
		return "", errors.New("ответ слишком большой")
	}
	b, err := io.ReadAll(io.LimitReader(r.Body, limit+1))
	if err != nil {
		return "", err
	}
	if int64(len(b)) > limit {
		return "", errors.New("ответ слишком большой")
	}
	return string(b), nil
}

// pathSet — файлы, выбранные пользователем в этом запуске. На Windows регистр букв в путях не важен.
type pathSet struct {
	mu   sync.Mutex
	m    map[string]bool
	dirs map[string]bool // папки целиком (только самопроверка --selftest)
}

func pathKey(p string) string {
	if p == "" {
		return ""
	}
	abs, err := filepath.Abs(p)
	if err != nil {
		return ""
	}
	abs = filepath.Clean(abs)
	if runtime.GOOS == "windows" {
		abs = strings.ToLower(abs)
	}
	return abs
}

func (s *pathSet) add(p string) {
	k := pathKey(p)
	if k == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.m == nil {
		s.m = map[string]bool{}
	}
	s.m[k] = true
}

func (s *pathSet) addDir(d string) {
	k := pathKey(d)
	if k == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.dirs == nil {
		s.dirs = map[string]bool{}
	}
	s.dirs[k] = true
}

func (s *pathSet) has(p string) bool {
	k := pathKey(p)
	if k == "" {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.m[k] || s.dirs[filepath.Dir(k)]
}
