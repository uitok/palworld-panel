package api

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/gin-gonic/gin"

	"palpanel/internal/db"
	"palpanel/internal/paldefender"
)

type gmBatchRequest struct {
	Targets paldefender.GMBatchTargets `json:"targets"`
	Grant   json.RawMessage            `json:"grant"`
}

type gmBatchTargetRequest struct {
	Targets *paldefender.GMBatchTargets `json:"targets,omitempty"`
}

type gmItemBundleRequest struct {
	Name        string                  `json:"name"`
	Description string                  `json:"description"`
	Items       []paldefender.ItemGrant `json:"items"`
}

var (
	errGMItemBundleNotFound = errors.New("item bundle was not found")
	errGMGrantBatchNotFound = errors.New("grant history entry was not found")
)

func (s *Server) palDefenderGMBatchItems(c *gin.Context) {
	s.palDefenderGMBatch(c, "items")
}

func (s *Server) palDefenderGMBatchPals(c *gin.Context) {
	s.palDefenderGMBatch(c, "pals")
}

func (s *Server) palDefenderGMBatchProgression(c *gin.Context) {
	s.palDefenderGMBatch(c, "progression")
}

func (s *Server) palDefenderGMBatch(c *gin.Context, kind string) {
	var request gmBatchRequest
	if err := bindPalDefenderGMJSON(c, &request); err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	targets, err := paldefender.NormalizeGMBatchTargets(request.Targets)
	if err != nil {
		failPalDefenderGM(c, err)
		return
	}
	grant, err := s.defender.PrepareGMBatchGrant(kind, request.Grant)
	if err != nil {
		failPalDefenderGM(c, err)
		return
	}
	request.Targets, request.Grant = targets, grant.Payload
	s.runGMBatch(c, request, func(context.Context) (gmBatchPlan, error) {
		return gmBatchPlan{batch: db.GMGrantBatch{Kind: kind}, targets: targets, grant: grant}, nil
	})
}

func (s *Server) palDefenderGMListItemBundles(c *gin.Context) {
	bundles, err := s.store.ListGMItemBundles(c.Request.Context())
	if err != nil {
		failGMGrantStorage(c, err)
		return
	}
	ok(c, gin.H{"bundles": bundles})
}

func (s *Server) palDefenderGMCreateItemBundle(c *gin.Context) {
	s.palDefenderGMSaveItemBundle(c, "bundle-"+rand.Text(), true)
}

func (s *Server) palDefenderGMUpdateItemBundle(c *gin.Context) {
	s.palDefenderGMSaveItemBundle(c, c.Param("id"), false)
}

func (s *Server) palDefenderGMSaveItemBundle(c *gin.Context, id string, create bool) {
	var request gmItemBundleRequest
	if err := bindPalDefenderGMJSON(c, &request); err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	name := strings.TrimSpace(request.Name)
	description := strings.TrimSpace(request.Description)
	if name == "" || utf8.RuneCountInString(name) > 80 || strings.ContainsFunc(name, unicode.IsControl) {
		fail(c, http.StatusBadRequest, "invalid_bundle_name", "name must contain 1 to 80 characters without control characters")
		return
	}
	if utf8.RuneCountInString(description) > 500 {
		fail(c, http.StatusBadRequest, "invalid_bundle_description", "description must contain at most 500 characters")
		return
	}
	if err := paldefender.ValidateItemGrants(request.Items); err != nil {
		failPalDefenderGM(c, err)
		return
	}
	items, err := json.Marshal(request.Items)
	if err != nil {
		failGMGrantStorage(c, err)
		return
	}
	bundle := db.GMItemBundle{ID: id, Name: name, Description: description, Items: items}
	if create {
		bundle, err = s.store.CreateGMItemBundle(c.Request.Context(), bundle)
	} else {
		bundle, err = s.store.UpdateGMItemBundle(c.Request.Context(), bundle)
	}
	if errors.Is(err, sql.ErrNoRows) {
		fail(c, http.StatusNotFound, "item_bundle_not_found", errGMItemBundleNotFound.Error())
		return
	}
	if err != nil {
		failGMGrantStorage(c, err)
		return
	}
	if create {
		created(c, bundle)
	} else {
		ok(c, bundle)
	}
}

func (s *Server) palDefenderGMDeleteItemBundle(c *gin.Context) {
	err := s.store.DeleteGMItemBundle(c.Request.Context(), c.Param("id"))
	switch {
	case errors.Is(err, sql.ErrNoRows):
		fail(c, http.StatusNotFound, "item_bundle_not_found", errGMItemBundleNotFound.Error())
	case err != nil:
		failGMGrantStorage(c, err)
	default:
		ok(c, gin.H{"deleted": true})
	}
}

func (s *Server) palDefenderGMSendItemBundle(c *gin.Context) {
	request, valid := bindGMTargetRequest(c, false)
	if !valid {
		return
	}
	bundleID := c.Param("id")
	s.runGMBatch(c, request, func(ctx context.Context) (gmBatchPlan, error) {
		bundle, err := s.store.GetGMItemBundle(ctx, bundleID)
		if errors.Is(err, sql.ErrNoRows) {
			err = errGMItemBundleNotFound
		}
		if err != nil {
			return gmBatchPlan{}, err
		}
		payload, err := json.Marshal(struct {
			Items json.RawMessage `json:"Items"`
		}{Items: bundle.Items})
		if err != nil {
			return gmBatchPlan{}, err
		}
		grant, err := s.defender.PrepareGMBatchGrant("items", payload)
		return gmBatchPlan{
			batch:   db.GMGrantBatch{Kind: "items", BundleID: bundle.ID, BundleName: bundle.Name},
			targets: *request.Targets,
			grant:   grant,
		}, err
	})
}

func (s *Server) palDefenderGMGrantHistory(c *gin.Context) {
	grants, err := s.store.ListGMGrantBatches(c.Request.Context())
	if err != nil {
		failGMGrantStorage(c, err)
		return
	}
	ok(c, gin.H{"grants": grants})
}

func (s *Server) palDefenderGMResendGrant(c *gin.Context) {
	request, valid := bindGMTargetRequest(c, true)
	if !valid {
		return
	}
	originalID := c.Param("id")
	s.runGMBatch(c, request, func(ctx context.Context) (gmBatchPlan, error) {
		original, err := s.store.GetGMGrantBatch(ctx, originalID)
		if errors.Is(err, sql.ErrNoRows) {
			err = errGMGrantBatchNotFound
		}
		if err != nil {
			return gmBatchPlan{}, err
		}
		plan := gmBatchPlan{
			batch: db.GMGrantBatch{Kind: original.Kind, BundleID: original.BundleID, BundleName: original.BundleName, ResendOf: original.ID},
		}
		if request.Targets != nil {
			plan.targets = *request.Targets
		} else {
			for _, receipt := range original.Receipts {
				plan.recipientSnapshot = append(plan.recipientSnapshot, receipt.PlayerID)
			}
		}
		plan.grant, err = s.defender.PrepareGMBatchGrant(original.Kind, original.Grant)
		return plan, err
	})
}

func bindGMTargetRequest(c *gin.Context, optional bool) (gmBatchTargetRequest, bool) {
	var request gmBatchTargetRequest
	if err := bindPalDefenderGMJSON(c, &request); err != nil && !(optional && errors.Is(err, io.EOF)) {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return request, false
	}
	if optional && request.Targets == nil {
		return request, true
	}
	if request.Targets == nil {
		fail(c, http.StatusBadRequest, "invalid_targets", "targets are required")
		return request, false
	}
	targets, err := paldefender.NormalizeGMBatchTargets(*request.Targets)
	if err != nil {
		failPalDefenderGM(c, err)
		return request, false
	}
	request.Targets = &targets
	return request, true
}

type gmBatchPlan struct {
	batch             db.GMGrantBatch
	targets           paldefender.GMBatchTargets
	recipientSnapshot []string
	grant             paldefender.GMBatchGrant
}

func (s *Server) runGMBatch(c *gin.Context, request any, prepare func(context.Context) (gmBatchPlan, error)) {
	key := c.GetHeader(palDefenderGMRequestHeader)
	if key == "" {
		fail(c, http.StatusBadRequest, "idempotency_key_required", palDefenderGMRequestHeader+" is required for GM grants")
		return
	}
	if !gmIdempotencyKeyPattern.MatchString(key) {
		fail(c, http.StatusBadRequest, "invalid_idempotency_key", palDefenderGMRequestHeader+" must contain 8 to 128 safe ASCII characters")
		return
	}
	principal := CurrentPrincipal(c)
	scope := principal.UserID
	if scope == "" {
		scope = fmt.Sprintf("%s:%s", principal.Role, principal.Name)
	}
	payload, err := json.Marshal(request)
	if err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", "request could not be encoded")
		return
	}
	fingerprint := gmBatchHash(c.Request.Method + "\n" + c.FullPath() + "\n" + c.Param("id") + "\n" + string(payload))
	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()

	if s.replayGMBatch(c, ctx, scope, key, fingerprint) {
		return
	}
	plan, err := prepare(ctx)
	switch {
	case errors.Is(err, errGMItemBundleNotFound):
		fail(c, http.StatusNotFound, "item_bundle_not_found", err.Error())
		return
	case errors.Is(err, errGMGrantBatchNotFound):
		fail(c, http.StatusNotFound, "grant_not_found", err.Error())
		return
	case errors.Is(err, paldefender.ErrInvalidRESTRequest):
		failPalDefenderGM(c, err)
		return
	case err != nil:
		failGMGrantStorage(c, err)
		return
	}
	playerIDs := plan.recipientSnapshot
	if len(playerIDs) == 0 {
		playerIDs, err = s.defender.GMBatchPlayerIDs(ctx, plan.targets)
		if err != nil {
			failPalDefenderGM(c, err)
			return
		}
	}

	batch := plan.batch
	batch.ID = "grant-" + rand.Text()
	batch.Fingerprint = fingerprint
	batch.Grant = plan.grant.Payload
	for _, id := range playerIDs {
		batch.Receipts = append(batch.Receipts, db.GMGrantReceipt{
			PlayerID:       id,
			IdempotencyKey: gmBatchHash(batch.ID + "\x00" + id),
		})
	}
	reserved, err := s.store.ReserveGMGrantBatch(ctx, scope, key, batch)
	if err != nil {
		failGMGrantStorage(c, err)
		return
	}
	if !reserved {
		if !s.replayGMBatch(c, ctx, scope, key, fingerprint) {
			failGMGrantStorage(c, errors.New("grant reservation could not be retrieved"))
		}
		return
	}

	if err := s.executeGMBatch(ctx, batch, plan.grant); err != nil {
		failGMGrantStorage(c, err)
		return
	}
	storage, stop := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer stop()
	finished, err := s.store.GetGMGrantBatch(storage, batch.ID)
	if err != nil {
		failGMGrantStorage(c, err)
		return
	}
	ok(c, finished)
}

func (s *Server) replayGMBatch(c *gin.Context, ctx context.Context, scope, key, fingerprint string) bool {
	existing, err := s.store.FindGMGrantBatch(ctx, scope, key)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return false
	case err != nil:
		failGMGrantStorage(c, err)
	case existing.Fingerprint != fingerprint:
		fail(c, http.StatusConflict, "idempotency_key_reused", errGMIdempotencyConflict.Error())
	default:
		c.Header(palDefenderGMReplayHeader, "true")
		ok(c, existing)
	}
	return true
}

func (s *Server) executeGMBatch(ctx context.Context, batch db.GMGrantBatch, grant paldefender.GMBatchGrant) error {
	for _, receipt := range batch.Receipts {
		// The game server has no idempotency header. Claim the player durably
		// before sending anything, and preserve uncertain outcomes for review.
		storage, stop := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		if ctx.Err() != nil {
			err := s.store.CancelPendingGMGrantReceipts(storage, batch.ID)
			stop()
			return err
		}
		started, err := s.store.StartGMGrantReceipt(storage, receipt.IdempotencyKey)
		stop()
		if err != nil {
			return err
		}
		if !started {
			continue
		}

		result, err := grant.Apply(ctx, receipt.PlayerID)
		setGMGrantReceipt(&receipt, result, err)
		storage, stop = context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		err = s.store.FinishGMGrantReceipt(storage, receipt)
		stop()
		if err != nil {
			return err
		}
	}
	return nil
}

func setGMGrantReceipt(receipt *db.GMGrantReceipt, result any, err error) {
	if err == nil {
		receipt.Status = "succeeded"
		if encoded, marshalErr := json.Marshal(result); marshalErr == nil && len(encoded) <= 2048 {
			receipt.Result = encoded
		}
		return
	}
	var restErr *paldefender.RESTError
	switch {
	case errors.As(err, &restErr) && restErr.Status >= 400 && restErr.Status < 500 && restErr.Status != http.StatusRequestTimeout:
		receipt.Status = "failed"
		receipt.Error = restErr.Message
	case errors.Is(err, paldefender.ErrInvalidRESTRequest),
		errors.Is(err, paldefender.ErrRESTTokenMissing),
		errors.Is(err, paldefender.ErrPalDefenderNotInstalled),
		errors.Is(err, paldefender.ErrPalDefenderNotLoaded),
		errors.Is(err, paldefender.ErrPalDefenderRESTDisabled),
		errors.Is(err, paldefender.ErrRESTInvalidConfiguration):
		receipt.Status = "failed"
		receipt.Error = err.Error()
	default:
		receipt.Status = "unknown"
		receipt.Error = "PalDefender did not confirm whether this grant was applied"
	}
}

func gmBatchHash(value string) string {
	digest := sha256.Sum256([]byte(value))
	return hex.EncodeToString(digest[:])
}

func failGMGrantStorage(c *gin.Context, err error) {
	slog.Error("PalDefender GM grant database operation failed", "error", err)
	fail(c, http.StatusInternalServerError, "gm_storage_failed", "Could not read or write GM grant data")
}
