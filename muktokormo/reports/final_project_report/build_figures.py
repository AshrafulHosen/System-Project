
"""Draw the added diagrams and tuning plot as vector PDFs."""
import json
from pathlib import Path
import sys

import matplotlib.pyplot as plt
from matplotlib.patches import Ellipse, FancyArrowPatch, FancyBboxPatch, Polygon, Rectangle

OUTPUT = Path(__file__).resolve().parent / "figures"
INK = "#20252a"
LINE = "#52616c"
LIGHT = "#f3f5f6"
BLUE = "#185c84"

plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 11, "pdf.fonttype": 42})


def canvas(height, units=100):
    fig, ax = plt.subplots(figsize=(8, height), layout="constrained")
    ax.set(xlim=(0, 100), ylim=(0, units))
    ax.axis("off")
    return fig, ax


def box(ax, x, y, w, h, label, *, fill=LIGHT):
    ax.add_patch(FancyBboxPatch(
        (x - w / 2, y - h / 2), w, h,
        boxstyle="round,pad=0.15,rounding_size=1.2", fc=fill, ec=LINE, lw=1.25,
    ))
    ax.text(x, y, label, ha="center", va="center", color=INK)


def arrow(ax, start, end, *, dotted=False):
    ax.add_patch(FancyArrowPatch(
        start, end, arrowstyle="-|>", mutation_scale=13, ec=LINE, fc=LINE,
        lw=1.25, linestyle="--" if dotted else "-", shrinkA=0, shrinkB=0,
    ))


def save(fig, name):
    fig.savefig(OUTPUT / name, format="pdf", bbox_inches="tight", pad_inches=.03)
    plt.close(fig)


def actor(ax, x, y, label):
    ax.add_patch(Ellipse((x, y + 8), 2.8, 5.4, fc="white", ec=INK, lw=1.2))
    ax.plot([x, x], [y + 5.3, y - 3], color=INK, lw=1.2)
    ax.plot([x - 3, x + 3], [y + 2, y + 2], color=INK, lw=1.2)
    ax.plot([x - 2.5, x, x + 2.5], [y - 8, y - 3, y - 8], color=INK, lw=1.2)
    ax.text(x, y - 12, label, ha="center", va="top", color=INK, weight="bold", fontsize=10)


def use_cases():
    fig, ax = canvas(2.85)
    ax.add_patch(Rectangle((18, 5), 64, 90, ec=LINE, fc="white", lw=1.1))
    ax.text(50, 89, "Muktokormo", ha="center", va="center", weight="bold", color=INK)

    actor(ax, 7, 58, "Client")
    actor(ax, 93, 58, "Freelancer")
    actor(ax, 93, 17, "Administrator")
    client = (10, 60)
    freelancer = (90, 60)
    admin = (90, 19)

    for x, y, width, label, associations in [
        (34, 73, 27, "Post jobs and\nreview bids", [(client, "left")]),
        (66, 73, 27, "Find jobs and\nsubmit a bid", [(freelancer, "right")]),
        (34, 53, 27, "Fund milestones\nand review work", [(client, "left")]),
        (66, 53, 27, "Accept terms and\ndeliver work", [(freelancer, "right")]),
        (50, 32, 27, "Leave a review", [(client, "left"), (freelancer, "right")]),
        (50, 13.5, 32, "Inspect flagged reviews", [(admin, "right")]),
    ]:
        for (ax_x, ax_y), side in associations:
            edge = x - width / 2 if side == "left" else x + width / 2
            ax.plot([ax_x, edge], [ax_y, y], color=LINE, lw=1.05, zorder=1)
        ax.add_patch(Ellipse((x, y), width, 14, fc=LIGHT, ec=LINE, lw=1.2, zorder=2))
        ax.text(x, y, label, ha="center", va="center", color=INK, fontsize=9.5, zorder=3)
    save(fig, "use-cases.pdf")


def review_activity():
    fig, ax = canvas(3.55)
    left = 33
    right = 78
    ax.add_patch(Ellipse((left, 94), 2.2, 4, color=INK))
    for y, label in [
        (81, "Accept eligible feedback"),
        (65, "Score six review signals"),
        (29, "Queue for moderation"),
        (14, "Save the moderator's decision"),
    ]:
        box(ax, left, y, 46, 9, label)
    ax.add_patch(Polygon(
        [(left, 56), (47, 47), (left, 38), (19, 47)],
        closed=True, ec=LINE, fc="white", lw=1.25,
    ))
    ax.text(left, 47, "Score > 30?", ha="center", va="center", color=INK)
    box(ax, right, 47, 31, 9, "Keep review visible")

    for top, bottom in [(92, 85.5), (76.5, 69.5), (60.5, 56),
                        (38, 33.5), (24.5, 18.5), (9.5, 7.2)]:
        arrow(ax, (left, top), (left, bottom))
    arrow(ax, (47, 47), (62.5, 47))
    ax.text(36, 36, "Yes", ha="left", va="center", color=INK, fontsize=10)
    ax.text(54.75, 49.5, "No", ha="center", va="bottom", color=INK, fontsize=10)

    ax.plot([right, right, 43], [42.5, 4, 4], color=LINE, lw=1.25)
    arrow(ax, (43, 4), (34.75, 4))
    ax.add_patch(Ellipse((left, 4), 2.3, 4.4, color=INK))
    ax.add_patch(Ellipse((left, 4), 3.5, 6.4, fill=False, ec=INK, lw=1.1))
    save(fig, "review-activity.pdf")


def funding_sequence():
    fig, ax = canvas(3.7)
    xs = [12, 37, 64, 89]
    for x, label in zip(xs, ["Client browser", "Next.js server", "Payment gateway", "Internal ledger"]):
        box(ax, x, 92, 19.5, 9, label)
        ax.plot([x, x], [6, 87.5], linestyle="--", color="#a0a9ad", lw=1)
    for start, end, y, label, dotted in [
        (0, 1, 78, "Request milestone funding", False),
        (1, 2, 68, "Open hosted checkout", False),
        (2, 0, 58, "Show checkout to client", True),
        (2, 1, 48, "Send payment callback", False),
        (1, 2, 38, "Validate gateway result", False),
        (2, 1, 28, "Return verified result", True),
        (1, 3, 18, "Record funding for the expected transaction", False),
    ]:
        x1, x2 = xs[start], xs[end]
        arrow(ax, (x1, y), (x2, y), dotted=dotted)
        ax.text((x1+x2)/2, y+1.4, label, ha="center", va="bottom", color=INK, fontsize=9.6)
    ax.text(63, 8, "Validation failure leaves funding unchanged.", ha="center", color=INK, fontsize=9.7)
    save(fig, "funding-sequence.pdf")


def tuning_plot(data):
    fig, ax = plt.subplots(figsize=(8, 3.75), layout="constrained")
    x = range(101)
    ax.axhspan(30, 60, color="#eaf1f5", label="Suspicious score range")
    ax.axhline(30, color="#737373", linestyle=":", linewidth=1.1)
    ax.plot(x, data["original"]["curve"], color="#333333", ls="--", lw=2, label="Original rule C8")
    ax.plot(x, data["candidate"]["curve"], color=BLUE, lw=2, label="Candidate rule C8")
    ax.scatter([45, 45], [data["original"]["curve"][45], data["candidate"]["curve"][45]], s=23, color=["#333333", BLUE], zorder=5)
    ax.annotate("11.54", (45, 11.54), xytext=(48, 6), color=INK)
    ax.annotate("42.50", (45, 42.5), xytext=(48, 48), color=BLUE)
    ax.set(xlabel="Transaction-risk input (0–100)", ylabel="Final fuzzy score",
           xlim=(0, 100), ylim=(0, 65), yticks=[0, 10, 20, 30, 40, 50, 60])
    ax.legend(loc="upper left", fontsize=9, frameon=True, ncol=3)
    ax.grid(axis="y", alpha=.18)
    save(fig, "fuzzy-tuning.pdf")


if __name__ == "__main__":
    use_cases()
    review_activity()
    funding_sequence()
    with Path(sys.argv[1]).open(encoding="utf-8-sig") as data_file:
        tuning_plot(json.load(data_file))

