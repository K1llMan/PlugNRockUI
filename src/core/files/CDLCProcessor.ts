import type { LoadedSong, SongMeta } from "../../types";

import { EntryProcessorManager } from "./EntryProcessorManager";
import { FeedpakArrangement } from "./cdlcFormats/FeedpakArrangement";
import { JsonArrangement } from "./cdlcFormats/JsonArrangement";
import { JsonFolderArrangement } from "./cdlcFormats/JsonFolderArrangement";
import { PsarcArrangement } from "./cdlcFormats/PsarcArrangement";
import { XmlArrangement } from "./cdlcFormats/XmlArrangement";
import { XmlFolderArrangement } from "./cdlcFormats/XmlFolderArrangement";

const formatsProcessor = new EntryProcessorManager<LoadedSong, SongMeta>([
    new PsarcArrangement(),
    new FeedpakArrangement(),
    new XmlFolderArrangement(),
    new XmlArrangement(),
    new JsonFolderArrangement(),
    new JsonArrangement()
])

export { formatsProcessor as CDLCProcessor };