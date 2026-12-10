package api

import (
	"context"
	"errors"
	"net/http"
	"runtime"
	"time"

	"github.com/gin-gonic/gin"

	"palpanel/internal/communityservers"
	"palpanel/internal/docker"
	"palpanel/internal/networkproxy"
	"palpanel/internal/server"
)

type communityProxyFetcher struct {
	baseURL string
	proxy   *networkproxy.Service
}

func (f communityProxyFetcher) Fetch(ctx context.Context, query communityservers.Query) ([]communityservers.Server, int, error) {
	rawProxy := ""
	if f.proxy != nil {
		var err error
		rawProxy, err = f.proxy.CommunityProxyURL()
		if err != nil {
			return nil, 0, err
		}
	}
	client, err := communityservers.NewClient(f.baseURL, rawProxy)
	if err != nil {
		return nil, 0, err
	}
	return client.Fetch(ctx, query)
}

func (s *Server) getNetworkProxyConfig(c *gin.Context) {
	config, err := s.networkProxy.Config()
	if err != nil {
		fail(c, http.StatusInternalServerError, "network_proxy_read_failed", err.Error())
		return
	}
	ok(c, config)
}

func (s *Server) putNetworkProxyConfig(c *gin.Context) {
	var request networkproxy.ConfigUpdate
	if err := c.ShouldBindJSON(&request); err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	config, err := s.networkProxy.Update(request)
	if err != nil {
		failNetworkProxy(c, err, "network_proxy_write_failed")
		return
	}
	ok(c, config)
}

func (s *Server) testNetworkProxy(c *gin.Context) {
	var request networkproxy.TestRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	ctx := c.Request.Context()
	started := time.Now()
	result, err := s.networkProxy.Test(ctx, request.Scope)
	if err != nil {
		var validationErr *networkproxy.ValidationError
		if errors.As(err, &validationErr) {
			fail(c, http.StatusBadRequest, "network_proxy_invalid", validationErr.Message)
			return
		}
		result.OK = false
		result.Message = err.Error()
		ok(c, result)
		return
	}
	if runtime.GOOS == "linux" {
		switch result.Scope {
		case "install":
			if err := s.testInstallProxyContainer(ctx, &result); err != nil {
				fail(c, http.StatusInternalServerError, "runtime_read_failed", err.Error())
				return
			}
		case "all":
			install, community := result.Checks[0], result.Checks[1]
			if install.OK {
				probeCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
				err := s.testInstallProxyContainer(probeCtx, &install)
				cancel()
				if err != nil {
					install.OK = false
					install.FailureStage = "runtime_read"
					install.Message = err.Error()
				}
				result = networkproxy.AggregateTestResults(install, community, time.Since(started))
			}
		}
	}
	ok(c, result)
}

func (s *Server) testInstallProxyContainer(ctx context.Context, result *networkproxy.TestResult) error {
	mode, err := s.server.RuntimeMode(ctx)
	if err != nil {
		return err
	}
	if mode != server.RuntimeWineDocker {
		return nil
	}
	container, err := docker.NewRunner(s.cfg).TestInstallProxy(ctx, result.Target)
	result.DockerOK = container.OK
	result.DockerLatencyMS = container.Latency.Milliseconds()
	result.HostNetwork = container.HostNetwork
	result.BridgeEnabled = container.BridgeEnabled
	result.Diagnostic = container.Diagnostic
	if err != nil {
		result.OK = false
		result.FailureStage = container.FailureStage
		result.Message = err.Error()
		return nil
	}
	result.OK = result.HostOK && result.DockerOK
	result.LatencyMS += result.DockerLatencyMS
	result.Message = "host and Docker container proxy tests passed"
	return nil
}

func failNetworkProxy(c *gin.Context, err error, fallbackCode string) {
	var validationErr *networkproxy.ValidationError
	if errors.As(err, &validationErr) {
		fail(c, http.StatusBadRequest, "network_proxy_invalid", validationErr.Message)
		return
	}
	fail(c, http.StatusInternalServerError, fallbackCode, err.Error())
}
