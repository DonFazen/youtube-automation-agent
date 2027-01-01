// Local build overlay for the two issue collection functions in OpenSSF
// criticality_score v2.0.4. The upstream IssuesSource still calculates comment
// frequency and the upstream scoring code receives those signals directly.
package legacy

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/google/go-github/v47/github"
	"github.com/ossf/criticality_score/v2/internal/githubapi"
)

type IssueState string

const (
	IssueStateAll    = "all"
	IssueStateOpen   = "open"
	IssueStateClosed = "closed"
)

func FetchIssueCount(ctx context.Context, c *githubapi.Client, owner, name string, state IssueState, lookback time.Duration) (int, error) {
	return countRecords(ctx, c.Rest(), owner, name, state, lookback)
}

func FetchIssueCommentCount(ctx context.Context, c *githubapi.Client, owner, name string, lookback time.Duration) (int, error) {
	return countRecords(ctx, c.Rest(), owner, name, "", lookback)
}

// Follow GitHub's next URL verbatim, including opaque cursors. Neither a last
// page number nor a numeric page in the next URL is guaranteed.
func nextPage(current *url.URL, headers http.Header) (string, error) {
	for _, header := range headers.Values("Link") {
		for _, link := range strings.Split(header, ",") {
			parts := strings.Split(link, ";")
			for _, param := range parts[1:] {
				key, value, _ := strings.Cut(strings.TrimSpace(param), "=")
				if !strings.EqualFold(strings.TrimSpace(key), "rel") || strings.Trim(strings.TrimSpace(value), "\"") != "next" {
					continue
				}
				target := strings.TrimSpace(parts[0])
				if len(target) < 3 || target[0] != '<' || target[len(target)-1] != '>' {
					return "", errors.New("malformed GitHub next link")
				}
				next, err := current.Parse(target[1 : len(target)-1])
				if err != nil || next.Scheme != current.Scheme || next.Host != current.Host || next.User != nil || next.Fragment != "" {
					return "", errors.New("invalid GitHub pagination destination")
				}
				return next.String(), nil
			}
		}
	}
	return "", nil
}

func countRecords(ctx context.Context, client *github.Client, owner, name string, state IssueState, lookback time.Duration) (int, error) {
	endpoint := "repos/" + url.PathEscape(owner) + "/" + url.PathEscape(name) + "/issues"
	query := url.Values{}
	query.Set("since", time.Now().UTC().Add(-lookback).Format(time.RFC3339))
	query.Set("per_page", "100")
	if state == "" {
		endpoint += "/comments"
	} else {
		query.Set("state", string(state))
	}
	next := endpoint + "?" + query.Encode()
	visited := map[string]bool{}
	ids := map[int64]struct{}{}
	for next != "" {
		req, err := client.NewRequest(http.MethodGet, next, nil)
		if err != nil {
			return 0, err
		}
		key := req.URL.String()
		if visited[key] {
			return 0, errors.New("repeated GitHub page")
		}
		visited[key] = true
		var rows []struct {
			ID int64 `json:"id"`
		}
		resp, err := client.Do(ctx, req, &rows)
		if err != nil {
			return 0, err
		}
		if rows == nil {
			return 0, errors.New("missing GitHub page")
		}
		for _, r := range rows {
			if r.ID <= 0 {
				return 0, errors.New("missing GitHub record ID")
			}
			ids[r.ID] = struct{}{}
		}
		next, err = nextPage(req.URL, resp.Header)
		if err != nil {
			return 0, err
		}
	}
	return len(ids), nil
}
