//go:build !linux && !windows

package steamcmd

import "context"

func secureDepotHome(ctx context.Context, path string) error { return securePrivatePath(ctx, path) }

func prepareDepotCache(context.Context, string, string) (string, func() error, error) {
	return "", nil, ErrDepotUnsupported
}
