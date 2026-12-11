using System.Text.Json;
using PalCalc.Bridge;
using Xunit;

namespace PalCalc.Bridge.Tests;

public class SolverJobStateTests
{
    private static SolverJob NewJob(string id = "job-1") => new(id, new SolveRequest(
        RequestId: id,
        SaveFingerprint: "fp",
        OwnedPals: [],
        Target: new TargetInput("Lamball", null, null, null, 0, 0, 0),
        Settings: null,
        GameSettings: null
    ));

    private static SolveResponse SampleResult => new("fp", []);

    [Fact]
    public void NewJobStartsQueued()
    {
        var job = NewJob();
        var snapshot = job.Snapshot();
        Assert.Equal("queued", snapshot.Status);
        Assert.Null(snapshot.FinishedAt);
        Assert.Equal("job-1", snapshot.Id);
    }

    [Fact]
    public void CancelQueuedJobFinalizesImmediately()
    {
        var job = NewJob();
        Assert.True(job.TryCancel(out var snapshot));
        Assert.Equal("canceled", snapshot.Status);
        Assert.NotNull(snapshot.FinishedAt);
        Assert.Equal("canceled", snapshot.ErrorCode);
    }

    [Fact]
    public async Task CancelQueuedJobReleasesGateWaiter()
    {
        // A queued job is parked on gate.WaitAsync(job.Token); canceling it must fire the token,
        // otherwise the waiter lingers and can still start solving after the job is already canceled.
        var job = NewJob();
        var gate = new SemaphoreSlim(0);
        var waiter = gate.WaitAsync(job.Token);

        Assert.True(job.TryCancel(out _));

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => waiter);
        Assert.True(job.Token.IsCancellationRequested);
    }

    [Fact]
    public void CancelRunningJobFiresToken()
    {
        var job = NewJob();
        job.MarkStarted();
        Assert.True(job.TryCancel(out _));

        var deadline = DateTime.UtcNow.AddSeconds(5);
        while (!job.Token.IsCancellationRequested && DateTime.UtcNow < deadline)
        {
            Thread.Sleep(10);
        }
        Assert.True(job.Token.IsCancellationRequested);
    }

    [Fact]
    public void WildPalLimitIsBounded()
    {
        Assert.InRange(SolverJob.MaxWildPalsLimit, 1, 100);
    }

    [Fact]
    public void CancelIsIdempotentAndNeverRevivesFinishedJob()
    {
        var job = NewJob();
        job.MarkStarted();
        Assert.True(job.TryComplete(SampleResult));

        Assert.False(job.TryCancel(out var first));
        Assert.Equal("completed", first.Status);

        Assert.False(job.TryCancel(out var second));
        Assert.Equal("completed", second.Status);
    }

    [Fact]
    public void TerminalStateCannotBeOverwritten()
    {
        var job = NewJob();
        job.MarkStarted();
        Assert.True(job.TryComplete(SampleResult));

        Assert.False(job.TryPause(out var paused));
        Assert.Equal("completed", paused.Status);
        Assert.False(job.TryResume(out var resumed));
        Assert.Equal("completed", resumed.Status);
        Assert.False(job.TryFail("solver_failed", "late failure"));
        Assert.False(job.TryMarkCanceled("canceled", "late cancel"));
        Assert.Equal("completed", job.Snapshot().Status);
    }

    [Fact]
    public void CancelingRunningJobReachesCanceledWithoutBuryingResultOfRace()
    {
        var job = NewJob();
        job.MarkStarted();
        Assert.True(job.TryCancel(out var canceling));
        Assert.Equal("canceling", canceling.Status);

        // The solver observes the token and reports cancellation; the job settles in a terminal state.
        Assert.True(job.TryMarkCanceled("canceled", "solver job was canceled"));
        Assert.Equal("canceled", job.Snapshot().Status);

        // A late completion from the solver thread must not flip a canceled job back to completed.
        Assert.False(job.TryComplete(SampleResult));
        Assert.Equal("canceled", job.Snapshot().Status);
    }

    [Fact]
    public async Task CancelingRunningJobEventuallySettlesAsCanceled()
    {
        var job = NewJob();
        job.MarkStarted();
        job.TryCancel(out _);

        var deadline = DateTime.UtcNow.AddSeconds(5);
        while (job.Snapshot().Status != "canceled" && DateTime.UtcNow < deadline)
        {
            await Task.Delay(10);
        }
        Assert.Equal("canceled", job.Snapshot().Status);
    }

    [Fact]
    public void PauseOnlyAppliesToRunningJob()
    {
        var queued = NewJob("queued");
        Assert.False(queued.TryPause(out var queuedSnapshot));
        Assert.Equal("queued", queuedSnapshot.Status);

        var running = NewJob("running");
        running.MarkStarted();
        Assert.True(running.TryPause(out var paused));
        Assert.Equal("paused", paused.Status);
        Assert.True(running.Controller.IsPaused);

        Assert.False(running.TryPause(out var twice));
        Assert.Equal("paused", twice.Status);

        Assert.True(running.TryResume(out var resumed));
        Assert.Equal("running", resumed.Status);
        Assert.False(running.Controller.IsPaused);

        Assert.False(running.TryResume(out var twiceResumed));
        Assert.Equal("running", twiceResumed.Status);
    }

    [Fact]
    public void CancelUnpausesSoSolverCanObserveCancellation()
    {
        var job = NewJob();
        job.MarkStarted();
        Assert.True(job.TryPause(out _));
        Assert.True(job.Controller.IsPaused);

        Assert.True(job.TryCancel(out var snapshot));
        Assert.Equal("canceling", snapshot.Status);
        Assert.False(job.Controller.IsPaused);
    }

    [Fact]
    public void ProgressIsIgnoredAfterJobFinished()
    {
        var job = NewJob();
        job.MarkStarted();
        job.ReportProgress("breeding", 3, 10, 30, 100);
        Assert.Equal("breeding", job.Snapshot().Phase);
        Assert.Equal(3, job.Snapshot().Step);

        Assert.True(job.TryFail("solver_failed", "boom"));
        var finished = job.Snapshot();
        job.ReportProgress("finished", 9, 10, 99, 100);

        var after = job.Snapshot();
        Assert.Equal("breeding", after.Phase);
        Assert.Equal(3, after.Step);
        Assert.Equal("failed", after.Status);
        Assert.Equal("solver_failed", finished.ErrorCode);
    }

    [Fact]
    public void SnapshotSerializesWithSnakeCaseFields()
    {
        var job = NewJob();
        var json = JsonSerializer.Serialize(job.Snapshot());
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        Assert.Equal("queued", root.GetProperty("status").GetString());
        Assert.Equal(0, root.GetProperty("work_processed").GetInt64());
        Assert.True(root.TryGetProperty("target_steps", out _));
        Assert.True(root.TryGetProperty("finished_at", out _));
        Assert.True(root.TryGetProperty("result_count", out _));
    }
}

public class JobBookTests
{
    private static SolverJob NewJob(string id) => new(id, new SolveRequest(
        RequestId: id, SaveFingerprint: "fp", OwnedPals: [],
        Target: new TargetInput("Lamball", null, null, null, 0, 0, 0), Settings: null, GameSettings: null
    ));

    [Fact]
    public void EvictsFinishedJobsPastRetentionAndDisposesThem()
    {
        var now = DateTimeOffset.UtcNow;
        var book = new JobBook(TimeSpan.FromMinutes(30), () => now);
        var old = NewJob("old");
        var fresh = NewJob("fresh");
        Assert.True(book.TryAdd(old));
        Assert.True(book.TryAdd(fresh));

        old.TryCancel(out _);
        fresh.MarkStarted();

        // Nothing is expired yet.
        Assert.Equal(0, book.Sweep());
        Assert.Equal(2, book.Count);

        now = now.AddMinutes(31);
        Assert.Equal(1, book.Sweep());
        Assert.False(book.TryGetValue("old", out _));
        Assert.True(book.TryGetValue("fresh", out _));

        // A disposed job's cancellation source is no longer usable; canceling again must not throw.
        Assert.False(old.TryCancel(out _));
    }

    [Fact]
    public void RunningJobsAreNeverEvicted()
    {
        var now = DateTimeOffset.UtcNow;
        var book = new JobBook(TimeSpan.FromMinutes(1), () => now);
        var running = NewJob("running");
        Assert.True(book.TryAdd(running));
        running.MarkStarted();

        now = now.AddHours(2);
        Assert.Equal(0, book.Sweep());
        Assert.True(book.TryGetValue("running", out _));
    }

    [Fact]
    public void CancelAllSettlesEveryRegisteredJob()
    {
        var book = new JobBook(TimeSpan.FromMinutes(30));
        var first = NewJob("first");
        var second = NewJob("second");
        Assert.True(book.TryAdd(first));
        Assert.True(book.TryAdd(second));

        book.CancelAll();

        Assert.Equal("canceled", first.Snapshot().Status);
        Assert.Equal("canceled", second.Snapshot().Status);
    }

    [Fact]
    public async Task TryAddSweepsExpiredFinishedJobs()
    {
        var now = DateTimeOffset.UtcNow;
        var book = new JobBook(TimeSpan.FromMinutes(30), () => now);
        var old = NewJob("old");
        Assert.True(book.TryAdd(old));
        old.TryFail("solver_failed", "done");
        now = now.AddMinutes(45);

        Assert.True(book.TryAdd(NewJob("new")));
        Assert.False(book.TryGetValue("old", out _));
        Assert.Equal(1, book.Count);
    }

    [Fact]
    public void InternalTokenAuthValidatesConstantTimeMatch()
    {
        Assert.True(InternalTokenAuth.IsAuthorized("", null));
        Assert.False(InternalTokenAuth.IsAuthorized("secret-token", null));
        Assert.False(InternalTokenAuth.IsAuthorized("secret-token", "wrong-token"));
        Assert.True(InternalTokenAuth.IsAuthorized("secret-token", "secret-token"));
        Assert.True(InternalTokenAuth.IsAuthorized("secret-token", "  secret-token  "));
    }
}
