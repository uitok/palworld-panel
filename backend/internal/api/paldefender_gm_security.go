package api

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"

	"palpanel/internal/paldefender"
)

func (s *Server) palDefenderRevokeRESTToken(c *gin.Context) {
	var request struct {
		Name string `json:"name"`
	}
	if err := bindPalDefenderGMJSON(c, &request); err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	result, err := s.defender.RevokeRESTToken(c.Request.Context(), request.Name)
	switch {
	case errors.Is(err, paldefender.ErrInvalidRESTRequest):
		fail(c, http.StatusBadRequest, "invalid_token_name", err.Error())
	case errors.Is(err, paldefender.ErrRESTTokenNotFound):
		fail(c, http.StatusNotFound, "paldefender_token_not_found", err.Error())
	case errors.Is(err, paldefender.ErrRESTTokenAmbiguous):
		fail(c, http.StatusConflict, "paldefender_token_ambiguous", err.Error())
	case err != nil:
		fail(c, http.StatusInternalServerError, "paldefender_token_revoke_failed", "Could not revoke the PalDefender REST token")
	default:
		ok(c, result)
	}
}
