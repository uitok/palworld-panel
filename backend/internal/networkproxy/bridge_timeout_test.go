package networkproxy

import (
	"bufio"
	"context"
	"io"
	"net"
	"net/http"
	"net/url"
	"testing"
	"time"
)

func TestCONNECTHandshakeTimeoutClosesStalledUpstream(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	received := make(chan string, 1)
	closed := make(chan error, 1)
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			closed <- err
			return
		}
		defer conn.Close()
		_ = conn.SetDeadline(time.Now().Add(3 * time.Second))
		reader := bufio.NewReader(conn)
		request, err := http.ReadRequest(reader)
		if err != nil {
			closed <- err
			return
		}
		received <- request.Method
		// Leave the handshake incomplete and wait for the bridge to close.
		_, err = io.Copy(io.Discard, reader)
		closed <- err
	}()

	upstream := &url.URL{Scheme: "http", Host: listener.Addr().String()}
	ctx, cancel := context.WithTimeout(t.Context(), 300*time.Millisecond)
	defer cancel()
	result := make(chan error, 1)
	go func() {
		conn, err := dialThroughProxy(ctx, upstream, "example.test:443")
		if conn != nil {
			conn.Close()
		}
		result <- err
	}()
	select {
	case err := <-result:
		if err == nil {
			t.Fatal("stalled proxy unexpectedly completed CONNECT")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("CONNECT exceeded its handshake timeout")
	}
	select {
	case method := <-received:
		if method != http.MethodConnect {
			t.Fatalf("upstream method = %s", method)
		}
	default:
		t.Fatal("upstream did not receive CONNECT")
	}
	select {
	case err := <-closed:
		if err != nil {
			t.Fatalf("the bridge did not close its upstream socket: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("upstream socket stayed open after CONNECT failed")
	}
}
