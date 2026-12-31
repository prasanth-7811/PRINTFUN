import { Link } from 'react-router-dom'
import { ArrowRight, ImagePlus, Type } from 'lucide-react'

/**
 * The ready-made design collection is being redrawn as print-ready artwork that
 * PRINTHEAVEN owns. Until it is ready this page explains that and points to the
 * studio, and the library is left out of the menus.
 */
export default function DesignLibraryPage() {
  return (
    <div className="min-h-[70vh] bg-zinc-50 flex items-center justify-center px-4 py-16">
      <div className="max-w-lg text-center">
        <p className="text-sm font-medium text-zinc-400 uppercase tracking-widest mb-3">Design Library</p>
        <h1 className="text-3xl font-black text-zinc-900 mb-4">New designs are on the way</h1>
        <p className="text-zinc-600 mb-8">
          We're preparing a collection of original, print-ready designs. Meanwhile, you can print your own artwork or text in the Design Studio.
        </p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Link to="/design-studio" className="inline-flex items-center justify-center gap-2 bg-black text-white px-6 py-3 rounded-xl font-semibold text-sm hover:bg-zinc-800">
            <ImagePlus size={16} /> Upload your design <ArrowRight size={14} />
          </Link>
          <Link to="/design-studio" className="inline-flex items-center justify-center gap-2 border border-zinc-300 text-zinc-800 px-6 py-3 rounded-xl font-semibold text-sm hover:border-zinc-900">
            <Type size={16} /> Add your own text
          </Link>
        </div>
      </div>
    </div>
  )
}
