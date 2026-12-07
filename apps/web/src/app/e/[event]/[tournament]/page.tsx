// A Tournament in an Event is served at `/e/{event}/{tournament}`: the same page as `/t/{tournament}`
// (events spec §6.1). Every route under here re-exports the page it shares.
export { default, generateMetadata } from "@/app/t/[tournament]/page";
