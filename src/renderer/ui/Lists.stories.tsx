import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  Circle,
  Image as ImageIcon,
  Loader2,
  Search,
} from "./icons";
import { Skeleton } from "./Skeleton";
import { Section } from "./storyHelpers";
import { SidebarKindGlyph } from "../sidebar/SidebarKindGlyph";

function ListsGallery() {
  return (
    <div>
      <Section title="Sidebar conversation rows" stack>
        <div className="sidebar" style={{ width: 280, background: "var(--bg)" }}>
          <div className="sidebar-list">
            <div className="sidebar-item active" data-kind="chat">
              <SidebarKindGlyph kind="chat" />
              <span className="sidebar-item-title">Active conversation</span>
            </div>
            <div className="sidebar-item" data-kind="chat">
              <span className="sidebar-item-spinner" aria-hidden>
                <Loader2 size={12} className="voice-spinner" />
              </span>
              <span className="sidebar-item-title">Processing…</span>
            </div>
            <div className="sidebar-item" data-kind="chat">
              <SidebarKindGlyph kind="chat" />
              <Skeleton className="ui-skeleton--sidebar-title" title="ui-skeleton--sidebar-title" />
            </div>
            <div className="sidebar-item" data-kind="dictation">
              <SidebarKindGlyph kind="dictation" />
              <span className="sidebar-item-title">Morning dictation</span>
            </div>
            <div className="sidebar-item" data-kind="note">
              <SidebarKindGlyph kind="note" />
              <span className="sidebar-item-title">Pinned note draft</span>
            </div>
            <div className="sidebar-item" data-kind="image">
              <SidebarKindGlyph kind="image" />
              <span className="sidebar-item-title">Moodboard exploration</span>
            </div>
          </div>
        </div>
      </Section>

      <Section title="Search results" stack>
        <div style={{ maxWidth: 480 }}>
          <button type="button" className="search-result-item list-item-base">
            <Search size={16} className="search-result-item__icon" aria-hidden />
            <span className="search-result-item__body">
              <span className="search-result-title">
                How to <mark className="search-highlight">sync</mark> with iOS
              </span>
              <span className="search-result-snippet">
                Pairing uses a short code and QR so devices can…
              </span>
            </span>
          </button>
          <button type="button" className="search-result-item list-item-base">
            <ImageIcon size={16} className="search-result-item__icon" aria-hidden />
            <span className="search-result-item__body">
              <span className="search-result-title">Moodboard exploration</span>
              <span className="search-result-snippet">Image · yesterday</span>
            </span>
          </button>
        </div>
      </Section>

      <Section title="Notes list items" stack>
        <div style={{ maxWidth: 360 }}>
          <button type="button" className="notes-surface__note-item">
            <span className="notes-surface__note-title">Architecture dump</span>
            <span className="notes-surface__note-meta">
              <span className="notes-surface__note-word-count">842 words</span>
              <span className="notes-surface__note-time">2h ago</span>
            </span>
          </button>
          <button type="button" className="notes-surface__template-card">
            <span className="notes-surface__template-title">Blank note</span>
            <span className="notes-surface__template-preview">Start from scratch</span>
          </button>
        </div>
      </Section>
    </div>
  );
}

const meta = {
  title: "UI/Lists",
  component: ListsGallery,
} satisfies Meta<typeof ListsGallery>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Gallery: Story = {};
