package dashboardsvc

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

// SetDefaultVariantRequest names the SKU to make its family's default.
type SetDefaultVariantRequest struct {
	ResourceID string `json:"resourceId" binding:"required" example:"phone-nusa-x1-black-128-6"`
}

// HandleSetDefaultVariant (POST /catalogs/:id/variant-default) makes one SKU
// the default of its variant family (resourceAttributes.isDefaultVariant
// true) and every other SKU of the family not the default, in one
// transaction -- Release 2 (ION-R2-TRD-0003) allows exactly one default.
//
//	@Summary		Make a SKU its variant family's default
//	@ID			setDefaultVariant
//	@Description	Sets resourceAttributes.isDefaultVariant to true on the named resource and to false on every other resource of the catalog with the same variantFamilyId (one transaction). The default SKU is the one buyer apps show first. Publish again for the change to reach the network.
//	@Tags			catalogs
//	@Accept			json
//	@Produce		json
//	@Security		BearerAuth
//	@Param			id		path	string						true	"Catalog id, without the <bppId>/ prefix"
//	@Param			body	body	SetDefaultVariantRequest	true	"The SKU to make the default"
//	@Success		200	{object}	StatusUpdatedResponse	"Updated"
//	@Failure		400	{object}	auth.ErrorResponse	"Invalid JSON or resourceId missing, or the resource has no variantFamilyId (not a variant)"
//	@Failure		401	{object}	auth.ErrorResponse	"Bearer token missing (missing bearer token), or invalid or expired (invalid or expired token)"
//	@Failure		403	{object}	auth.NoProviderResponse	"Valid token, but no seller profile (users row) for it; call POST /api/v1/auth/bootstrap"
//	@Failure		404	{object}	auth.ErrorResponse	"catalog not found, or resource not found"
//	@Failure		500	{object}	auth.ErrorResponse	"Database or internal error (raw error text)"
//	@Router			/api/v1/catalogs/{id}/variant-default [post]
func (h *Handler) HandleSetDefaultVariant(c *gin.Context) {
	catalogID := c.Param("id")
	var req SetDefaultVariantRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if !h.editableCatalog(c, catalogID) {
		return
	}
	ctx := c.Request.Context()
	tx, err := h.pool.Begin(ctx)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	var familyID *string
	err = tx.QueryRow(ctx, `
		SELECT NULLIF(resource_attributes->>'variantFamilyId', '') FROM resources
		 WHERE id = $1 AND catalog_id = $2 AND bpp_id = $3 AND deleted_at IS NULL
		 FOR UPDATE`,
		req.ResourceID, catalogID, h.cfg.BppID).Scan(&familyID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "resource not found"})
		return
	}
	if familyID == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "resource " + req.ResourceID + " is not a variant (no variantFamilyId)"})
		return
	}
	if _, err := tx.Exec(ctx, `
		UPDATE resources
		   SET resource_attributes = jsonb_set(resource_attributes, '{isDefaultVariant}', to_jsonb(id = $1)),
		       updated_at = NOW()
		 WHERE catalog_id = $2 AND bpp_id = $3 AND deleted_at IS NULL
		   AND resource_attributes->>'variantFamilyId' = $4`,
		req.ResourceID, catalogID, h.cfg.BppID, *familyID); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "update family: " + err.Error()})
		return
	}
	if err := tx.Commit(ctx); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "updated"})
}
