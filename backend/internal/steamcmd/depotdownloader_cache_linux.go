package steamcmd

import (
	"context"
	"path/filepath"
)

func secureDepotHome(ctx context.Context, path string) error { return securePrivatePath(ctx, path) }

func prepareDepotCache(_ context.Context, home, binary string) (string, func() error, error) {
	cache, err := createDepotStore(filepath.Join(home, "IsolatedStorage"), depotFileURI(binary))
	return cache, func() error { return nil }, err
}
