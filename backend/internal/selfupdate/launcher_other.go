//go:build !linux && !windows

package selfupdate

func (s *Service) local() localUpdater { return localUpdater{} }

func (s *Service) run(localUpdater, string, string, bool) error { return ErrUnavailable }
