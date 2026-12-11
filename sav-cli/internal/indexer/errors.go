package indexer

import (
	"context"
	"errors"
	"fmt"
)

const (
	CodeParserIncompatible = "parser_incompatible"
	CodeSavePathNotFound   = "save_path_not_found"
	CodeLevelSavNotFound   = "level_sav_not_found"
	CodeIndexFailed        = "index_failed"
	CodeIndexCanceled      = "index_canceled"
)

type Error struct {
	Code    string
	Message string
	cause   error
}

func (e *Error) Error() string {
	if e == nil {
		return ""
	}
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

func NewError(code, format string, args ...any) *Error {
	return &Error{Code: code, Message: fmt.Sprintf(format, args...)}
}

func ParserIncompatible(format string, args ...any) *Error {
	return NewError(CodeParserIncompatible, format, args...)
}

// canceled wraps the context error so callers can still tell a client
// disconnect from an expired deadline with errors.Is.
func canceled(err error) *Error {
	return &Error{Code: CodeIndexCanceled, Message: err.Error(), cause: err}
}

// Unwrap returns the context error that stopped the index.
func (e *Error) Unwrap() error {
	return e.cause
}

// IsTimeout reports whether the index stopped because its deadline passed.
func IsTimeout(err error) bool {
	var indexed *Error
	return errors.As(err, &indexed) && errors.Is(err, context.DeadlineExceeded)
}
