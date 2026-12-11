//go:build windows

package main

import (
	"errors"
	"fmt"
	"runtime"
	"sync"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	wmNull            = 0x0000
	wmDestroy         = 0x0002
	wmClose           = 0x0010
	wmQueryEndSession = 0x0011
	wmEndSession      = 0x0016
	wmContextMenu     = 0x007B
	wmLButtonUp       = 0x0202
	wmLButtonDblClk   = 0x0203
	wmRButtonUp       = 0x0205
	wmTrayCallback    = 0x0400 + 1 // WM_USER + 1

	nimAdd    = 0x00000000
	nimDelete = 0x00000002

	nifMessage = 0x00000001
	nifIcon    = 0x00000002
	nifTip     = 0x00000004

	mfString    = 0x00000000
	mfSeparator = 0x00000800

	tpmRightButton = 0x0002
	tpmBottomAlign = 0x0020
	tpmReturnCmd   = 0x0100

	trayMenuOpenDashboard = 1001
	trayMenuOpenLogs      = 1002
	trayMenuExit          = 1003
	trayIconID            = 1
)

var (
	errTrayUnavailable = errors.New("system tray unavailable")

	shell32                      = windows.NewLazySystemDLL("shell32.dll")
	kernel32                     = windows.NewLazySystemDLL("kernel32.dll")
	shellNotifyIconProc          = shell32.NewProc("Shell_NotifyIconW")
	getModuleHandleProc          = kernel32.NewProc("GetModuleHandleW")
	registerClassExProc          = user32.NewProc("RegisterClassExW")
	unregisterClassProc          = user32.NewProc("UnregisterClassW")
	createWindowExProc           = user32.NewProc("CreateWindowExW")
	destroyWindowProc            = user32.NewProc("DestroyWindow")
	defWindowProc                = user32.NewProc("DefWindowProcW")
	getMessageProc               = user32.NewProc("GetMessageW")
	translateMessageProc         = user32.NewProc("TranslateMessage")
	dispatchMessageProc          = user32.NewProc("DispatchMessageW")
	postQuitMessageProc          = user32.NewProc("PostQuitMessage")
	createPopupMenuProc          = user32.NewProc("CreatePopupMenu")
	appendMenuProc               = user32.NewProc("AppendMenuW")
	destroyMenuProc              = user32.NewProc("DestroyMenu")
	trackPopupMenuProc           = user32.NewProc("TrackPopupMenu")
	setForegroundWindowProc      = user32.NewProc("SetForegroundWindow")
	getCursorPosProc             = user32.NewProc("GetCursorPos")
	registerWindowMessageProc    = user32.NewProc("RegisterWindowMessageW")
	loadIconProc                 = user32.NewProc("LoadIconW")
	destroyIconProc              = user32.NewProc("DestroyIcon")
	createIconFromResourceExProc = user32.NewProc("CreateIconFromResourceEx")
)

type winPoint struct {
	x int32
	y int32
}

type winMsg struct {
	hwnd    uintptr
	message uint32
	wParam  uintptr
	lParam  uintptr
	time    uint32
	pt      winPoint
}

type wndClassEx struct {
	cbSize        uint32
	style         uint32
	lpfnWndProc   uintptr
	cbClsExtra    int32
	cbWndExtra    int32
	hInstance     uintptr
	hIcon         uintptr
	hCursor       uintptr
	hbrBackground uintptr
	lpszMenuName  *uint16
	lpszClassName *uint16
	hIconSm       uintptr
}

type notifyIconData struct {
	cbSize           uint32
	hWnd             uintptr
	uID              uint32
	uFlags           uint32
	uCallbackMessage uint32
	hIcon            uintptr
	szTip            [128]uint16
	dwState          uint32
	dwStateMask      uint32
	szInfo           [256]uint16
	uVersion         uint32
	szInfoTitle      [64]uint16
	dwInfoFlags      uint32
	guidItem         windows.GUID
	hBalloonIcon     uintptr
}

type trayController struct {
	tooltip         string
	onOpenDashboard func()
	onOpenLogs      func()

	mu         sync.Mutex
	hwnd       uintptr
	closed     bool
	icon       uintptr
	ownedIcon  bool
	taskbarMsg uint32
}

var (
	activeTrayMu sync.RWMutex
	activeTrays  = map[uintptr]*trayController{}
	trayWndProc  = syscall.NewCallback(trayWindowProc)
)

func newTrayController(tooltip string, onOpenDashboard, onOpenLogs func()) *trayController {
	return &trayController{
		tooltip:         tooltip,
		onOpenDashboard: onOpenDashboard,
		onOpenLogs:      onOpenLogs,
	}
}

func (t *trayController) Run() error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	hInstance, _, _ := getModuleHandleProc.Call(0)
	className := fmt.Sprintf("PalPanelTrayWindow_%d", windows.GetCurrentThreadId())
	classNamePtr, err := windows.UTF16PtrFromString(className)
	if err != nil {
		return err
	}
	taskbarName, err := windows.UTF16PtrFromString("TaskbarCreated")
	if err == nil {
		msgID, _, _ := registerWindowMessageProc.Call(uintptr(unsafe.Pointer(taskbarName)))
		t.taskbarMsg = uint32(msgID)
	}

	wc := wndClassEx{
		cbSize:        uint32(unsafe.Sizeof(wndClassEx{})),
		lpfnWndProc:   trayWndProc,
		hInstance:     hInstance,
		lpszClassName: classNamePtr,
	}
	if atom, _, callErr := registerClassExProc.Call(uintptr(unsafe.Pointer(&wc))); atom == 0 {
		return fmt.Errorf("register tray window class: %w", callErr)
	}
	defer unregisterClassProc.Call(uintptr(unsafe.Pointer(classNamePtr)), hInstance)

	windowTitle, _ := windows.UTF16PtrFromString("PalPanel Tray")
	hwnd, _, callErr := createWindowExProc.Call(
		0,
		uintptr(unsafe.Pointer(classNamePtr)),
		uintptr(unsafe.Pointer(windowTitle)),
		0, 0, 0, 0, 0,
		0, 0, hInstance, 0,
	)
	if hwnd == 0 {
		return fmt.Errorf("create tray window: %w", callErr)
	}

	t.icon, t.ownedIcon = loadTrayIcon()
	defer func() {
		if t.ownedIcon && t.icon != 0 {
			destroyIconProc.Call(t.icon)
		}
	}()

	activeTrayMu.Lock()
	activeTrays[hwnd] = t
	activeTrayMu.Unlock()
	defer func() {
		activeTrayMu.Lock()
		delete(activeTrays, hwnd)
		activeTrayMu.Unlock()
	}()

	t.mu.Lock()
	alreadyClosed := t.closed
	t.hwnd = hwnd
	t.mu.Unlock()
	if alreadyClosed {
		destroyWindowProc.Call(hwnd)
		return nil
	}

	if !t.addIcon(hwnd) {
		destroyWindowProc.Call(hwnd)
		return errTrayUnavailable
	}
	defer t.deleteIcon(hwnd)

	var msg winMsg
	for {
		ret, _, _ := getMessageProc.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
		if int32(ret) <= 0 {
			break
		}
		translateMessageProc.Call(uintptr(unsafe.Pointer(&msg)))
		dispatchMessageProc.Call(uintptr(unsafe.Pointer(&msg)))
	}
	return nil
}

func (t *trayController) Close() {
	t.mu.Lock()
	t.closed = true
	hwnd := t.hwnd
	t.mu.Unlock()
	if hwnd != 0 {
		postMessageProc.Call(hwnd, wmClose, 0, 0)
	}
}

func (t *trayController) addIcon(hwnd uintptr) bool {
	nid := notifyIconData{
		cbSize:           uint32(unsafe.Sizeof(notifyIconData{})),
		hWnd:             hwnd,
		uID:              trayIconID,
		uFlags:           nifMessage | nifIcon | nifTip,
		uCallbackMessage: wmTrayCallback,
		hIcon:            t.icon,
	}
	copyUTF16(nid.szTip[:], t.tooltip)
	ret, _, _ := shellNotifyIconProc.Call(nimAdd, uintptr(unsafe.Pointer(&nid)))
	return ret != 0
}

func (t *trayController) deleteIcon(hwnd uintptr) {
	nid := notifyIconData{
		cbSize: uint32(unsafe.Sizeof(notifyIconData{})),
		hWnd:   hwnd,
		uID:    trayIconID,
	}
	shellNotifyIconProc.Call(nimDelete, uintptr(unsafe.Pointer(&nid)))
}

func (t *trayController) showMenu(hwnd uintptr) {
	menu, _, _ := createPopupMenuProc.Call()
	if menu == 0 {
		return
	}
	defer destroyMenuProc.Call(menu)

	appendTrayMenuItem(menu, mfString, trayMenuOpenDashboard, "打开面板")
	appendTrayMenuItem(menu, mfString, trayMenuOpenLogs, "查看日志")
	appendMenuProc.Call(menu, mfSeparator, 0, 0)
	appendTrayMenuItem(menu, mfString, trayMenuExit, "退出 PalPanel")

	var pt winPoint
	getCursorPosProc.Call(uintptr(unsafe.Pointer(&pt)))
	setForegroundWindowProc.Call(hwnd)
	cmd, _, _ := trackPopupMenuProc.Call(
		menu,
		tpmRightButton|tpmBottomAlign|tpmReturnCmd,
		uintptr(pt.x),
		uintptr(pt.y),
		0,
		hwnd,
		0,
	)
	postMessageProc.Call(hwnd, wmNull, 0, 0)

	switch cmd {
	case trayMenuOpenDashboard:
		if t.onOpenDashboard != nil {
			t.onOpenDashboard()
		}
	case trayMenuOpenLogs:
		if t.onOpenLogs != nil {
			t.onOpenLogs()
		}
	case trayMenuExit:
		postMessageProc.Call(hwnd, wmClose, 0, 0)
	}
}

func appendTrayMenuItem(menu, flags, id uintptr, label string) {
	ptr, err := windows.UTF16PtrFromString(label)
	if err != nil {
		return
	}
	appendMenuProc.Call(menu, flags, id, uintptr(unsafe.Pointer(ptr)))
}

func copyUTF16(dst []uint16, text string) {
	if len(dst) == 0 {
		return
	}
	encoded, err := windows.UTF16FromString(text)
	if err != nil {
		return
	}
	limit := len(dst) - 1
	if len(encoded) > limit {
		encoded = encoded[:limit]
	}
	copy(dst, encoded)
	dst[len(encoded)] = 0
}

func trayWindowProc(hwnd uintptr, msg uint32, wParam, lParam uintptr) uintptr {
	activeTrayMu.RLock()
	tray := activeTrays[hwnd]
	activeTrayMu.RUnlock()

	if tray != nil && tray.taskbarMsg != 0 && msg == tray.taskbarMsg {
		tray.addIcon(hwnd)
		return 0
	}

	switch msg {
	case wmTrayCallback:
		switch uint32(lParam & 0xFFFF) {
		case wmLButtonUp, wmRButtonUp, wmContextMenu:
			if tray != nil {
				tray.showMenu(hwnd)
			}
			return 0
		case wmLButtonDblClk:
			if tray != nil && tray.onOpenDashboard != nil {
				tray.onOpenDashboard()
			}
			return 0
		}
	case wmQueryEndSession:
		return 1
	case wmEndSession:
		if wParam != 0 {
			destroyWindowProc.Call(hwnd)
		}
		return 0
	case wmClose:
		destroyWindowProc.Call(hwnd)
		return 0
	case wmDestroy:
		postQuitMessageProc.Call(0)
		return 0
	}
	ret, _, _ := defWindowProc.Call(hwnd, uintptr(msg), wParam, lParam)
	return ret
}
