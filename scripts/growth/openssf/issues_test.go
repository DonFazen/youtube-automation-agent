package legacy

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"

	"github.com/ossf/criticality_score/v2/internal/githubapi"
)

func fixtureClient(t *testing.T, handle http.HandlerFunc) *githubapi.Client {
	t.Helper()
	srv := httptest.NewServer(handle)
	t.Cleanup(srv.Close)
	c := githubapi.NewClient(srv.Client())
	c.Rest().BaseURL, _ = url.Parse(srv.URL + "/")
	return c
}

func TestCursorActivity(t *testing.T) {
	c := fixtureClient(t, func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if q.Get("after") == "a+b==" {
			fmt.Fprint(w, `[{"id":2},{"id":3}]`)
			return
		}
		if q.Get("page") == "2" {
			fmt.Fprint(w, `[{"id":6}]`)
			return
		}
		since, err := time.Parse(time.RFC3339, q.Get("since"))
		if err != nil || q.Get("per_page") != "100" || time.Since(since)-IssueLookback > 10*time.Second || time.Since(since) < IssueLookback {
			t.Errorf("unexpected lookback or page size: %v", q)
		}
		switch r.URL.Path {
		case "/repos/team/demo/issues":
			if q.Get("state") == "closed" {
				fmt.Fprint(w, `[{"id":1}]`)
				return
			}
			if q.Get("state") != "all" {
				t.Error("missing state=all")
			}
			w.Header().Set("Link", `<http://`+r.Host+`/repositories/20/issues?after=a%2Bb%3D%3D>; rel="next"`)
			fmt.Fprint(w, `[{"id":1},{"id":2,"pull_request":{}}]`)
		case "/repos/team/demo/issues/comments":
			if q.Has("state") {
				t.Error("state on comments")
			}
			w.Header().Set("Link", `<?page=2>; rel="next", <?page=2>; rel="last"`)
			fmt.Fprint(w, `[{"id":5}]`)
		default:
			t.Errorf("unexpected path %q", r.URL.Path)
		}
	})
	ctx := context.Background()
	for state, want := range map[IssueState]int{IssueStateAll: 3, IssueStateClosed: 1} {
		got, err := FetchIssueCount(ctx, c, "team", "demo", state, IssueLookback)
		if err != nil || got != want {
			t.Fatalf("%s count: %d, %v", state, got, err)
		}
	}
	got, err := FetchIssueCommentCount(ctx, c, "team", "demo", IssueLookback)
	if err != nil || got != 2 {
		t.Fatalf("comments: %d, %v", got, err)
	}
}

func TestEmptyAndCursorOnlyComments(t *testing.T) {
	for _, size := range []int{0, 1, 2} {
		c := fixtureClient(t, func(w http.ResponseWriter, r *http.Request) {
			if size == 0 {
				fmt.Fprint(w, "[]")
				return
			}
			if r.URL.Query().Get("after") == "z" {
				fmt.Fprint(w, `[{"id":88}]`)
				return
			}
			if size == 2 {
				w.Header().Set("Link", `<?after=z>; rel="next"`)
			}
			fmt.Fprint(w, `[{"id":44}]`)
		})
		got, err := FetchIssueCommentCount(context.Background(), c, "team", "demo", IssueLookback)
		if err != nil || got != size {
			t.Fatalf("expected %d comments, got %d, %v", size, got, err)
		}
	}
}

func TestNoPartialCounts(t *testing.T) {
	for _, mode := range []string{"bad-id", "api-failure", "bad-body", "cycle", "foreign-host", "bad-link"} {
		t.Run(mode, func(t *testing.T) {
			c := fixtureClient(t, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Query().Has("after") {
					switch mode {
					case "bad-id":
						fmt.Fprint(w, "[{}]")
						return
					case "bad-body":
						fmt.Fprint(w, "null")
						return
					case "api-failure":
						http.Error(w, "unavailable", 503)
						return
					}
				}
				link := `<?after=z>; rel="next"`
				if mode == "foreign-host" {
					link = `<https://wrong.invalid/issues>; rel="next"`
				}
				if mode == "bad-link" {
					link = `<>; rel="next"`
				}
				w.Header().Set("Link", link)
				fmt.Fprint(w, `[{"id":1}]`)
			})
			n, err := FetchIssueCount(context.Background(), c, "team", "demo", IssueStateAll, IssueLookback)
			if err == nil || n != 0 {
				t.Fatalf("partial count accepted: %d, %v", n, err)
			}
		})
	}
}
