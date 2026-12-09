---
title: When I'm lost, I rewrite `time`
date: 2026-12-09
tags: Zig, utils
description: I thought the clock would be the hard part. It was the exit code.
---

Some weeks I don't know what I'm doing.

I have a Spring Boot project I understand about half of. I have old academic work I keep pushing to tomorrow. I'm forty minutes into a tutorial I'll have forgotten by morning, there's a DSA list that never gets shorter, and on Saturday a contest will make me feel good or bad depending on a single number. Behind all of it is the race: the internship, then the better internship, then whatever comes after that. Everyone seems to be running. I couldn't tell you where it ends. I'm running too.

When it gets too loud, I pick a GNU utility and write my own. `time`, `wc`, `tee`, `ls`, `tree`, `cat`. Nothing hard. One file, small enough to finish in a day, with no rating, no deadline and nobody to impress.

This is the first one. It's `time`, in Zig.

## Why Zig

I write other languages, so it wasn't the only choice. I picked Zig because it gives me a little more control and doesn't lecture me about it. Some languages feel like a strict teacher telling you to stay on the line. Zig lets me be a bit reckless, in my own way, and the result is usually smaller than I expected. It's also the odd one out, quiet next to all the noise around Rust, Java and Python. That's the whole reason.

I'm on `0.18.0-dev.1710+77c8380a3`, built from source. Thinks are still moving, so this may not compile on your version.

## Control you can see

The build line lives at the top of the file, as a comment, so I never have to remember it:

```bash
zig build-exe time.zig -O ReleaseSmall -fstrip -fsingle-threaded
```

My debug prints cost nothing in the final binary:

```zig
const debug = false;

fn dbg(comptime fmt: []const u8, args: anytype) void {
    if (debug) print(fmt, args);
}
```

`debug` is known at compile time, so when it's false the print simply isn't there. I scatter `dbg` calls everywhere and the release build never pays for one.

There are no hidden allocations either. The only memory I ask for is a single arena for the arguments, and I can point at the line where it's used. The resource numbers come straight from the kernel:

```zig
var ru: linux.rusage = undefined;
const rc = linux.getrusage(linux.rusage.CHILDREN, &ru);
if (linux.errno(rc) != .SUCCESS) return error.RusageFailed;
```

## The number I'd never thought about

I assumed the clock would be the interesting part. It isn't. A clock is two reads and a subtraction.

The interesting part is what happens when the child dies. If it segfaults, the shell expects to see 139. That's 128 plus 11, and 11 is the number of the segfault signal. Every shell does this, so `time` has to hand the code back exactly as it came, or any script that wraps a command in it quietly breaks.

```zig
switch (term) {
    .exited => |code| {
        exit_code = code;
    },
    .signal => |sig| {
        exit_code = @intCast(128 + @as(u16, @intCast(@backingInt(sig))));
    },
    else => {
        exit_code = 1;
    },
}
```

I had never thought about that number before. Now I can't stop seeing it.

## Mine, not GNU's

I made a few small choices GNU `time` didn't. The default output is four lines you can actually read: real, user, sys and max memory. GNU's default is one long line of fields I've never wanted. I also print a blank line before the report, so it doesn't stick to whatever the program printed itself. Nobody will notice. I did it on purpose.

There are two flags so far. `-p` gives the POSIX format and `-v` gives the detailed one. Here is each mode running on `sleep`:

```
$ ./time sleep 1 && ./time -p sleep 2 && ./time -v sleep 3

real 1001ms
user 0ms
sys  0ms
maxrss 2344 KB

real 2.00
user 0.00
sys 0.00

real 3.002 s
user 0 us
sys 1301 us
max rss 2280 KB
minor faults 80
major faults 0
```

One second of sleeping came back as 1001ms. My guess is that the extra millisecond is the cost of spawning the child and waiting on it, though I haven't measured it. `sleep` does almost no work, so user is zero and sys is about a millisecond. The verbose mode shows 80 minor faults and no major ones, which is what I'd expect from a program that only waits.

It was the first thing that week that did exactly what I thought it would.

## Not finished

Format specifiers are still missing. The [GNU time manual](https://www.gnu.org/software/time/manual/time.html) lists all of them, so that's what I'll be working from. A mistyped command name also prints a Zig error trace instead of a clean message. That's the next post.

Then I went back to Spring Boot. Nothing about it had changed, but I could read it again. I think that's why I do this. A program I can finish gives me back a little clear thinking, and I carry that back to the things that aren't finished.

## Full Code Here
```zig
const std = @import("std");
const linux = std.os.linux;

const print = std.debug.print;
const debug = false;

fn dbg(comptime fmt: []const u8, args: anytype) void {
    if (debug) print(fmt, args);
}

fn tvToUs(tv: anytype) u64 {
    const sec: u64 = @intCast(tv.sec);
    const usec: u64 = @intCast(tv.usec);
    return sec * 1_000_000 + usec;
}

const Stats = struct {
    user_us: u64,
    sys_us: u64,
    max_rss_kb: u64,
    minor_faults: u64,
    major_faults: u64,

    fn collect() !Stats {
        var ru: linux.rusage = undefined;
        const rc = linux.getrusage(linux.rusage.CHILDREN, &ru);
        if (linux.errno(rc) != .SUCCESS) return error.RusageFailed;

        return .{
            .user_us = tvToUs(ru.utime),
            .sys_us = tvToUs(ru.stime),
            .max_rss_kb = @intCast(ru.maxrss),
            .minor_faults = @intCast(ru.minflt),
            .major_faults = @intCast(ru.majflt),
        };
    }
};

const Mode = enum { default, posix, verbose };

const Options = struct {
    mode: Mode = .default,
};

fn parseFlags(flags: []const [:0]const u8) !Options {
    var opts: Options = .{};

    for (flags) |f| {
        if (std.mem.eql(u8, f, "-p")) {
            opts.mode = .posix;
        } else if (std.mem.eql(u8, f, "-v")) {
            opts.mode = .verbose;
        } else {
            return error.UnknownFlag;
        }
    }
    return opts;
}

fn printPosix(elapsed_ns: i96, s: Stats) void {
    const real = @as(f64, @floatFromInt(elapsed_ns)) / 1_000_000_000.0;
    const user = @as(f64, @floatFromInt(s.user_us)) / 1_000_000.0;
    const sys = @as(f64, @floatFromInt(s.sys_us)) / 1_000_000.0;

    print("\nreal {d:.2}\nuser {d:.2}\nsys {d:.2}\n", .{ real, user, sys });
}

fn printVerbose(elapsed_ns: i96, s: Stats) void {
    const real = @as(f64, @floatFromInt(elapsed_ns)) / 1_000_000_000.0;

    print("\nreal {d:.3} s\n", .{real});
    print("user {d} us\n", .{s.user_us});
    print("sys {d} us\n", .{s.sys_us});
    print("max rss {d} KB\n", .{s.max_rss_kb});
    print("minor faults {d}\n", .{s.minor_faults});
    print("major faults {d}\n", .{s.major_faults});
}

pub fn main(init: std.process.Init) !u8 {
    const io = init.io;

    const arena = init.arena.allocator();
    const user_args_all = try init.minimal.args.toSlice(arena);
    const user_args = if (user_args_all.len > 1) user_args_all[1..] else &.{};

    // debuging
    for (user_args, 0..) |a, i| {
        dbg("argc[{d}]: {s}\n", .{ i, a });
    }

    // FIXME: had to make 2 variables for "--" edge cases in args
    // can be changed later, when i have a better idea
    var cmd_start: usize = user_args.len;
    var flags_end: usize = user_args.len;

    // split which args is mine and which args are theirs
    for (user_args, 0..) |arg, i| {
        if (std.mem.eql(u8, arg, "--")) {
            flags_end = i;
            cmd_start = i + 1;
            break;
        }
        if (!std.mem.startsWith(u8, arg, "-") or std.mem.eql(u8, arg, "-")) {
            flags_end = i;
            cmd_start = i;
            break;
        }
    }

    const mine = user_args[0..flags_end];
    const theirs = user_args[cmd_start..];

    // debugging
    dbg("\nmine:\n", .{});
    for (mine) |arg| {
        dbg("    {s} ", .{arg});
    }

    dbg("\ntheirs:\n", .{});
    for (theirs) |arg| {
        dbg("    {s} ", .{arg});
    }
    dbg("\n", .{});

    const opts = parseFlags(mine) catch {
        print("time: unknown option\n", .{});
        return 64;
    };

    if (theirs.len == 0) {
        print("Usage: time [options] command [args...]\n", .{});
        return 64;
    }

    const argv = try arena.alloc([]const u8, theirs.len);
    for (theirs, argv) |src, *dst| dst.* = src;

    const start = std.Io.Clock.awake.now(io);

    var child = try std.process.spawn(io, .{
        .argv = argv,
    });
    const term = try child.wait(io);

    const end = std.Io.Clock.awake.now(io);
    const elapsed = start.durationTo(end);

    var exit_code: u8 = 0;
    switch (term) {
        .exited => |code| {
            exit_code = code;
        },
        .signal => |sig| {
            exit_code = @intCast(128 + @as(u16, @intCast(@backingInt(sig))));
        },
        else => {
            exit_code = 1;
        },
    }

    // debugging
    dbg("\n{d}ms\n", .{@divTrunc(elapsed.nanoseconds, 1_000_000)});

    const stats = try Stats.collect();
    switch (opts.mode) {
        .posix => printPosix(elapsed.nanoseconds, stats),
        .verbose => printVerbose(elapsed.nanoseconds, stats),
        .default => {
            print("\nreal {d}ms\n", .{@divTrunc(elapsed.nanoseconds, 1_000_000)});
            print("user {d}ms\n", .{@divTrunc(stats.user_us, 1000)});
            print("sys  {d}ms\n", .{@divTrunc(stats.sys_us, 1000)});
            print("maxrss {d} KB\n", .{stats.max_rss_kb});
        },
    }

    return exit_code;
}
```
