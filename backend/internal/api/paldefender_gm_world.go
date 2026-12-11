package api

import (
	"context"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"palpanel/internal/paldefender"
)

func bindGMWorld[T any](c *gin.Context) (T, bool) {
	var request T
	if err := bindPalDefenderGMJSON(c, &request); err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return request, false
	}
	return request, true
}

func writeGMWorld[T any, R any](s *Server, c *gin.Context, action func(context.Context, T) (R, error)) {
	request, valid := bindGMWorld[T](c)
	if valid {
		s.runPalDefenderGMWrite(c, request, func(ctx context.Context) (any, error) { return action(ctx, request) })
	}
}

func (s *Server) palDefenderGMSummonPal(c *gin.Context) {
	writeGMSummon(s, c, s.defender.RESTSummonPal, s.defender.RCONSummonPal)
}

func (s *Server) palDefenderGMSummonNPC(c *gin.Context) {
	writeGMSummon(s, c, s.defender.RESTSummonNPC, s.defender.RCONSummonNPC)
}

func gmWorldTransport(c *gin.Context) (string, bool) {
	transport := c.DefaultQuery("transport", "rest")
	if transport != "rcon" && transport != "rest" {
		fail(c, http.StatusBadRequest, "paldefender_invalid_request", "transport must be rest or rcon")
		return "", false
	}
	return transport, true
}

func writeGMSummon[T any](s *Server, c *gin.Context, rest func(context.Context, T) (paldefender.RESTActionResult, error), rcon func(context.Context, T) (paldefender.RCONResult, error)) {
	request, valid := bindGMWorld[T](c)
	if !valid {
		return
	}
	transport, valid := gmWorldTransport(c)
	if !valid {
		return
	}
	s.runPalDefenderGMWrite(c, []any{request, transport}, func(ctx context.Context) (any, error) {
		if transport == "rcon" {
			return rcon(ctx, request)
		}
		return rest(ctx, request)
	})
}

func (s *Server) palDefenderGMKillBaseID(c *gin.Context) {
	id := c.Param("id")
	transport, valid := gmWorldTransport(c)
	if !valid {
		return
	}
	s.runPalDefenderGMWrite(c, []string{id, transport}, func(ctx context.Context) (any, error) {
		if transport == "rcon" {
			return s.defender.RCONKillBaseID(ctx, id)
		}
		return s.defender.RESTDeleteBase(ctx, id)
	})
}

func (s *Server) palDefenderGMFindUnusedBases(c *gin.Context) {
	result, err := s.defender.RCONFindUnusedBases(c.Request.Context())
	if err != nil {
		failPalDefenderGM(c, err)
		return
	}
	ok(c, result)
}

func (s *Server) palDefenderGMRuntimeSetting(c *gin.Context) {
	writeGMWorld(s, c, s.defender.RCONRuntimeSetting)
}

type gmIPBanRequest struct {
	IP        string `json:"ip"`
	Reason    string `json:"reason,omitempty"`
	Transport string `json:"transport,omitempty"`
}

func (s *Server) palDefenderGMIPBan(c *gin.Context)   { s.gmIPBan(c, false) }
func (s *Server) palDefenderGMIPUnban(c *gin.Context) { s.gmIPBan(c, true) }

func (s *Server) gmIPBan(c *gin.Context, unban bool) {
	request, valid := bindGMWorld[gmIPBanRequest](c)
	if !valid {
		return
	}
	switch request.Transport {
	case "", "rest":
		s.runPalDefenderGMWrite(c, request, func(ctx context.Context) (any, error) {
			return s.defender.RESTIPBan(ctx, request.IP, request.Reason, unban)
		})
	case "rcon":
		if strings.TrimSpace(request.Reason) != "" {
			fail(c, http.StatusBadRequest, "paldefender_invalid_request", "RCON IP bans do not accept a reason")
			return
		}
		s.runPalDefenderGMWrite(c, request, func(ctx context.Context) (any, error) {
			return s.defender.RCONIPBan(ctx, request.IP, unban)
		})
	default:
		fail(c, http.StatusBadRequest, "paldefender_invalid_request", "transport must be rest or rcon")
	}
}

func (s *Server) palDefenderGMGuild(c *gin.Context) {
	result, err := s.defender.RESTGuildDetail(c.Request.Context(), c.Param("id"))
	if err != nil {
		failPalDefenderGM(c, err)
		return
	}
	ok(c, result)
}

func (s *Server) palDefenderGMSetGuildLeader(c *gin.Context) {
	id := c.Param("id")
	s.runPalDefenderGMWrite(c, id, func(ctx context.Context) (any, error) {
		return s.defender.RCONSetGuildLeader(ctx, id)
	})
}

func (s *Server) palDefenderGMWorldMessage(c *gin.Context) {
	writeGMWorld(s, c, s.defender.RESTWorldMessage)
}
