// The diagnostic transport is separate from the reusable vertex functions.
#include "glass.hlsli"

struct Request {
    float4 fieldSag, localExtent, centreSpanCos, sinContact, material, xRow, yRow;
};
struct Response {
    float4 normalPath, directReturn, mirrorOffset, backExitTouch;
};
StructuredBuffer<Request> requests : register(t0);
RWStructuredBuffer<Response> outputs : register(u0);
cbuffer Size : register(b0) { uint count; uint3 padding; };

[numthreads(64, 1, 1)]
void main(uint3 id : SV_DispatchThreadID) {
    if (id.x >= count) return;
    Request r = requests[id.x];
    GlassSurface g;
    g.field = r.fieldSag.xyz;
    g.q = r.localExtent.xy;
    g.extent = r.localExtent.zw;
    g.centre = r.centreSpanCos.xy;
    g.span = r.centreSpanCos.z;
    g.rotation = float2(r.centreSpanCos.w, r.sinContact.x);
    GlassLoad load;
    load.contact = r.sinContact.yz;
    load.contactWeight = r.sinContact.w;
    load.pressure = r.material.x;
    load.thickness = r.material.y;
    load.sag = r.fieldSag.w;
    load.ior = r.material.z;
    load.strength = r.material.w;
    GlassMapping mapping;
    mapping.rowX = r.xRow.xyz;
    mapping.rowY = r.yRow.xyz;
    mapping.size = float2(r.xRow.w, r.yRow.w);
    GlassRays rays = GlassTrace(g, load, mapping);
    Response result;
    result.normalPath = float4(rays.normal, rays.pathLength);
    result.directReturn = float4(rays.directUV, rays.returnUV);
    result.mirrorOffset = float4(rays.mirrorUV, rays.offset);
    result.backExitTouch = float4(rays.backReflectance, rays.exitSine, rays.touch);
    outputs[id.x] = result;
}
